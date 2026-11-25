# 配信。CloudFront のディストリビューション 1 つで、パスごとに送り先と条件を変える。
#
#   パス        送り先        署名付き Cookie  用途
#   （既定）    S3            必要             一覧と閲覧の画面、data/list.json
#   pages/*     S3            必要             報告のページ。sandbox 付きの CSP を付ける
#   public/*    S3            不要             ログイン前に表示するページ
#   auth/*      Lambda auth   不要             ログインと Cookie の発行
#   api/*       Lambda api    必要             既読とピン
#
# Cookie がない要求には CloudFront が 403 を返す。その 403 を public/login-required.html に差し替える。

locals {
  site_origin = "https://${aws_cloudfront_distribution.site.domain_name}"

  # Function URL（https://xxxx.lambda-url.<region>.on.aws/）から、オリジンに指定するホスト名だけを取り出す。
  function_hosts = {
    for name, url in aws_lambda_function_url.function :
    name => trimsuffix(trimprefix(url.function_url, "https://"), "/")
  }

  # 一覧と閲覧の画面: 自サイトのファイルだけを読み込む。インラインのスクリプトとスタイルは使わない。
  shell_csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

  # 報告のページ: AI が生成した HTML なので、信頼しない前提で開く。
  #   sandbox allow-scripts  別のオリジンとして扱う（Cookie、localStorage、自サイトの API に触れない）。新しいタブも開けない
  #   connect-src 'none'     fetch や XHR で外へ送れない
  #   img-src data: など     外部の画像やフォントを読み込めない（URL に情報を載せて送る経路を閉じる）
  #   frame-ancestors 'self' 閲覧画面の枠の中でだけ表示できる
  # scripts/dev-server.mjs の PAGE_CSP と同じ内容にしておく。
  page_csp = "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data:; font-src data:; media-src data:; frame-src 'none'; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; base-uri 'none'; sandbox allow-scripts"

  all_methods  = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
  read_methods = ["GET", "HEAD"]
}

# ── オリジンへの署名（OAC） ──
# AWS 側に保存される説明文（description、comment）は英語で書く。日本語を受け付けない API があるため。

resource "aws_cloudfront_origin_access_control" "s3" {
  name                              = "${var.name}-s3"
  description                       = "Read the ${var.name} bucket only through CloudFront"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_origin_access_control" "lambda" {
  name                              = "${var.name}-lambda"
  description                       = "Invoke the ${var.name} function URLs only through CloudFront"
  origin_access_control_origin_type = "lambda"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# ── キャッシュ ──

# S3 から配る分: エッジに残さないが、圧縮はする。
# AWS が用意している CachingDisabled は圧縮も止めるので、TTL 0 のポリシーを自分で作る。
# 最大 TTL を 1 秒にしているのは、TTL がすべて 0 だと圧縮の設定を受け付けないため。
# （minorun365/html-share の infra/lib/html-share-stack.ts の注記による）
resource "aws_cloudfront_cache_policy" "site" {
  name        = "${var.name}-no-cache-compressed"
  comment     = "No caching (TTL 0) with gzip and brotli compression enabled"
  default_ttl = 0
  min_ttl     = 0
  max_ttl     = 1

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true

    cookies_config {
      cookie_behavior = "none"
    }

    headers_config {
      header_behavior = "none"
    }

    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

# Lambda へ送る分: 応答が Cookie や本文で変わるので、AWS が用意しているポリシーでキャッシュを止める。
data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

# Lambda へは、Host 以外のヘッダー、Cookie、クエリをすべて渡す。
# Host を渡さないのは、Function URL が自分のホスト名で届いた要求しか受け付けないため。
data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# ── 応答に付けるヘッダー ──

resource "aws_cloudfront_response_headers_policy" "shell" {
  name    = "${var.name}-shell"
  comment = "Headers for the list and viewer screens and Lambda responses"

  security_headers_config {
    content_security_policy {
      content_security_policy = local.shell_csp
      override                = true
    }

    content_type_options {
      override = true
    }

    frame_options {
      frame_option = "DENY"
      override     = true
    }

    referrer_policy {
      referrer_policy = "no-referrer"
      override        = true
    }

    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      override                   = true
    }
  }

  custom_headers_config {
    items {
      header   = "Cache-Control"
      value    = "no-store, max-age=0"
      override = true
    }

    items {
      header   = "X-Robots-Tag"
      value    = "noindex, nofollow, noarchive"
      override = true
    }
  }
}

resource "aws_cloudfront_response_headers_policy" "page" {
  name    = "${var.name}-page"
  comment = "Headers for report pages: CSP with sandbox"

  security_headers_config {
    content_security_policy {
      content_security_policy = local.page_csp
      override                = true
    }

    content_type_options {
      override = true
    }

    referrer_policy {
      referrer_policy = "no-referrer"
      override        = true
    }

    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      override                   = true
    }
  }

  custom_headers_config {
    items {
      header   = "Cache-Control"
      value    = "no-store, max-age=0"
      override = true
    }

    items {
      header   = "X-Robots-Tag"
      value    = "noindex, nofollow, noarchive"
      override = true
    }
  }
}

# ── CloudFront Functions ──

resource "aws_cloudfront_function" "page_redirect" {
  name    = "${var.name}-page-redirect"
  comment = "Redirect direct page views to the viewer screen"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = file("${path.module}/edge/page-redirect.js")
}

# ── ディストリビューション ──

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  comment             = var.name
  default_root_object = "index.html"
  http_version        = "http2and3"
  is_ipv6_enabled     = true

  # 200 は、北米、欧州、アジア（日本を含む）のエッジを使う。全世界（All）より転送料金の高い地域を外した設定。
  price_class = "PriceClass_200"

  origin {
    origin_id                = "s3"
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  dynamic "origin" {
    for_each = local.function_hosts

    content {
      origin_id                = origin.key
      domain_name              = origin.value
      origin_access_control_id = aws_cloudfront_origin_access_control.lambda.id

      custom_origin_config {
        http_port              = 80
        https_port             = 443
        origin_protocol_policy = "https-only"
        origin_ssl_protocols   = ["TLSv1.2"]
      }
    }
  }

  # 既定: 一覧と閲覧の画面、data/list.json。
  default_cache_behavior {
    target_origin_id           = "s3"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = local.read_methods
    cached_methods             = local.read_methods
    compress                   = true
    cache_policy_id            = aws_cloudfront_cache_policy.site.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.shell.id
    trusted_key_groups         = [aws_cloudfront_key_group.signing.id]
  }

  # 報告のページ。
  ordered_cache_behavior {
    path_pattern               = "pages/*"
    target_origin_id           = "s3"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = local.read_methods
    cached_methods             = local.read_methods
    compress                   = true
    cache_policy_id            = aws_cloudfront_cache_policy.site.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.page.id
    trusted_key_groups         = [aws_cloudfront_key_group.signing.id]

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.page_redirect.arn
    }
  }

  # ログイン前に表示するページ。trusted_key_groups を付けないので、Cookie がなくても開ける。
  ordered_cache_behavior {
    path_pattern               = "public/*"
    target_origin_id           = "s3"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = local.read_methods
    cached_methods             = local.read_methods
    compress                   = true
    cache_policy_id            = aws_cloudfront_cache_policy.site.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.shell.id
  }

  # ログイン。Cookie を発行する側なので、Cookie がなくても開ける。
  ordered_cache_behavior {
    path_pattern               = "auth/*"
    target_origin_id           = "auth"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = local.read_methods
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.shell.id
  }

  # 既読とピン。
  ordered_cache_behavior {
    path_pattern               = "api/*"
    target_origin_id           = "api"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = local.all_methods
    cached_methods             = local.read_methods
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.shell.id
    trusted_key_groups         = [aws_cloudfront_key_group.signing.id]
  }

  # 署名付き Cookie がない、または期限切れの要求には、CloudFront が 403 を返す。
  # その応答の本文を、ログインへ送るページに差し替える。状態コードは 403 のままにする
  # （一覧の画面の fetch が、403 を「ログインが必要」と判定するため）。
  custom_error_response {
    error_code            = 403
    response_code         = 403
    response_page_path    = "/public/login-required.html"
    error_caching_min_ttl = 0
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # 独自ドメインを使わないので、CloudFront の証明書（*.cloudfront.net）をそのまま使う。
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# ── CloudFront から Function URL を呼ぶ権限 ──
# AWS_IAM 認証の Function URL を呼ぶには、lambda:InvokeFunctionUrl と lambda:InvokeFunction の両方が要る。
# 呼び出し元は、このディストリビューションだけに絞る（source_arn）。

resource "aws_lambda_permission" "cloudfront_url" {
  for_each = local.functions

  statement_id           = "AllowCloudFrontInvokeFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.function[each.key].function_name
  principal              = "cloudfront.amazonaws.com"
  source_arn             = aws_cloudfront_distribution.site.arn
  function_url_auth_type = "AWS_IAM"
}

resource "aws_lambda_permission" "cloudfront_invoke" {
  for_each = local.functions

  statement_id             = "AllowCloudFrontInvokeFunction"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.function[each.key].function_name
  principal                = "cloudfront.amazonaws.com"
  source_arn               = aws_cloudfront_distribution.site.arn
  invoked_via_function_url = true
}
