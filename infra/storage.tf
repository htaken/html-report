# ページ、一覧、画面のファイルを置くバケット。公開はせず、CloudFront からだけ読ませる。
#
# キーの配置:
#   index.html、app/*   一覧と閲覧の画面（このファイルの aws_s3_object.web が置く）
#   public/*            ログイン前に表示するページ
#   data/list.json      ページの一覧（html-report publish が書く）
#   pages/<案件>/*.html 報告のページ（html-report publish が書く）

resource "aws_s3_bucket" "site" {
  bucket = "${var.name}-${local.account_id}"

  # false の間は、中身のあるバケットを destroy できない。
  force_destroy = !var.protect_from_destroy
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket = aws_s3_bucket.site.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ACL を無効にし、アクセスの可否をバケットポリシーだけで決める。
resource "aws_s3_bucket_ownership_controls" "site" {
  bucket = aws_s3_bucket.site.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

data "aws_iam_policy_document" "site_bucket" {
  # OAC（Origin Access Control）: CloudFront が S3 への要求に署名し、S3 は「このディストリビューションからの要求か」を
  # AWS:SourceArn で確かめる。
  statement {
    sid       = "CloudFrontRead"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.site.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.site.arn]
    }
  }

  # ListBucket がないと、S3 は存在しないキーに 404 の代わりに 403 を返す。
  # このサイトは 403 を「ログインが必要」の合図に使うので（cdn.tf の custom_error_response）、
  # 存在しないページは 404 で返るようにしておく。
  statement {
    sid       = "CloudFrontList"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.site.arn]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.site.arn]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.site.arn, "${aws_s3_bucket.site.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id
  policy = data.aws_iam_policy_document.site_bucket.json

  depends_on = [aws_s3_bucket_public_access_block.site]
}

# ── 画面のファイル ──
# web/ の中身をそのまま置く。ファイルを変えて apply すると、変わったものだけ置き直される。

locals {
  web_dir = "${path.module}/../web"
  web_files = toset([
    for file in fileset(local.web_dir, "**") : file
    if !endswith(file, ".DS_Store")
  ])
  content_types = {
    html = "text/html; charset=utf-8"
    js   = "text/javascript; charset=utf-8"
    css  = "text/css; charset=utf-8"
    json = "application/json; charset=utf-8"
    svg  = "image/svg+xml"
    png  = "image/png"
    ico  = "image/x-icon"
  }
}

resource "aws_s3_object" "web" {
  for_each = local.web_files

  bucket        = aws_s3_bucket.site.id
  key           = each.value
  source        = "${local.web_dir}/${each.value}"
  source_hash   = filemd5("${local.web_dir}/${each.value}")
  content_type  = lookup(local.content_types, reverse(split(".", each.value))[0], "application/octet-stream")
  cache_control = "no-store"
}
