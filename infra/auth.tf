# ログイン。Cognito のユーザープールに本人 1 人だけを登録し、Cognito が用意するログイン画面（Managed Login）を使う。
# 構成は minorun365/html-share の infra/lib/html-share-stack.ts（CDK）に合わせている。

locals {
  cognito_domain_prefix = var.cognito_domain_prefix != "" ? var.cognito_domain_prefix : "${var.name}-${local.account_id}"
  cognito_domain        = "${local.cognito_domain_prefix}.auth.${var.region}.amazoncognito.com"
  cognito_origin        = "https://${local.cognito_domain}"
}

# ログインのコードを SES から送る場合だけ作る、送信元アドレスの登録。
# 作成すると AWS から確認のメールが届く。そのリンクを開くまで、Cognito はこのアドレスを送信元として受け付けない。
resource "aws_sesv2_email_identity" "cognito" {
  count = var.ses_from_email != "" ? 1 : 0

  email_identity = var.ses_from_email
}

resource "aws_cognito_user_pool" "owner" {
  name = var.name

  # ses_from_email が空なら、このブロックを作らず、Cognito の既定の送信（1 日の通数に上限がある）を使う。
  dynamic "email_configuration" {
    for_each = var.ses_from_email != "" ? [1] : []

    content {
      email_sending_account = "DEVELOPER"
      source_arn            = aws_sesv2_email_identity.cognito[0].arn
      from_email_address    = var.ses_from_email
    }
  }

  # パスキーとメールのコードでのログインは、Essentials 以上で使える。
  user_pool_tier = "ESSENTIALS"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  mfa_configuration        = "OFF"
  deletion_protection      = var.protect_from_destroy ? "ACTIVE" : "INACTIVE"

  username_configuration {
    case_sensitive = false
  }

  # 利用者が自分で登録することはできない。ユーザーは下の aws_cognito_user だけ。
  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "admin_only"
      priority = 1
    }
  }

  # 最初の認証に使える方法。Cognito は、パスキーを有効にするとき PASSWORD も有効であることを求める。
  # 本人のユーザーはパスワードなしで作るので、実際に使うのはメールのコードとパスキーだけ。
  sign_in_policy {
    allowed_first_auth_factors = var.passkey_enabled ? ["PASSWORD", "EMAIL_OTP", "WEB_AUTHN"] : ["PASSWORD", "EMAIL_OTP"]
  }

  # パスキーの RP ID（どのドメインのパスキーか）は、ログイン画面のドメインにする。
  # ユーザープールの作成時にはそのドメインがまだないので、1 回目の apply ではこのブロックを作らない。
  dynamic "web_authn_configuration" {
    for_each = var.passkey_enabled ? [1] : []

    content {
      relying_party_id  = local.cognito_domain
      user_verification = "required"
    }
  }
}

resource "aws_cognito_user_pool_domain" "owner" {
  domain       = local.cognito_domain_prefix
  user_pool_id = aws_cognito_user_pool.owner.id

  # 2 = 新しいログイン画面（Managed Login）。パスキーの登録ページ（/passkeys/add）はこちらにだけある。
  managed_login_version = 2
}

resource "aws_cognito_user_pool_client" "site" {
  name         = var.name
  user_pool_id = aws_cognito_user_pool.owner.id

  # 秘密を持たないクライアント。代わりに PKCE を使う（functions/auth/handler.mjs の login）。
  generate_secret = false

  # ALLOW_USER_AUTH: メールのコードやパスキーなど、利用者が方法を選ぶ認証。
  explicit_auth_flows = ["ALLOW_USER_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]

  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  # aws.cognito.signin.user.admin は、ログイン直後にパスキーの数を数える API に要る。
  allowed_oauth_scopes         = ["openid", "email", "aws.cognito.signin.user.admin"]
  supported_identity_providers = ["COGNITO"]

  callback_urls        = ["${local.site_origin}/auth/callback"]
  default_redirect_uri = "${local.site_origin}/auth/callback"
  logout_urls          = ["${local.site_origin}/public/logged-out.html"]

  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  # トークンは Cookie の発行にしか使わないので短くする。サイトを開ける期間は Cookie の期限（30 日）で決まる。
  auth_session_validity  = 10
  access_token_validity  = 10
  id_token_validity      = 10
  refresh_token_validity = 1

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}

# 新しいログイン画面は、見た目の設定（ブランディング）が 1 つないと表示されない。Cognito の既定の見た目を使う。
resource "aws_cognito_managed_login_branding" "site" {
  user_pool_id = aws_cognito_user_pool.owner.id
  client_id    = aws_cognito_user_pool_client.site.id

  use_cognito_provided_values = true
}

# 本人のユーザー。パスワードは設定しない。招待メールも送らない（SUPPRESS）。
resource "aws_cognito_user" "owner" {
  user_pool_id   = aws_cognito_user_pool.owner.id
  username       = var.owner_email
  message_action = "SUPPRESS"

  attributes = {
    email          = var.owner_email
    email_verified = "true"
  }
}

# Lambda が実行時に読む設定。サイトの URL とクライアント ID は CloudFront と Cognito ができてから決まるので、
# Lambda の環境変数に直接書くと依存が循環する。ここに書き出し、Lambda にはパラメータの名前だけを渡す。
resource "aws_ssm_parameter" "config" {
  name        = local.config_parameter
  description = "Runtime settings read by the ${var.name} auth function"
  type        = "String"

  value = jsonencode({
    siteOrigin = local.site_origin
    clientId   = aws_cognito_user_pool_client.site.id
  })
}
