variable "name" {
  description = "リソース名の先頭に付ける名前。"
  type        = string
  default     = "html-report"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}$", var.name))
    error_message = "英小文字で始まり、英小文字、数字、ハイフンだけの 2〜31 文字にする。"
  }
}

variable "region" {
  description = "S3、Lambda、Cognito、DynamoDB を作るリージョン。CloudFront はリージョンを持たない。"
  type        = string
  default     = "ap-southeast-2"
}

variable "profile" {
  description = "Terraform が使う、管理用の AWS CLI のプロファイル名。公開用のプロファイルは publish_profile。"
  type        = string
  default     = "html-report-admin"
}

variable "publish_profile" {
  description = <<-EOT
    html-report publish と html-report inbox が使う AWS CLI のプロファイル名。
    publisher.tf の IAM ユーザーのアクセスキーを入れる（README.md の「公開用のアクセスキー」）。
  EOT
  type        = string
  default     = "html-report"
}

variable "owner_email" {
  description = "このサイトを開ける本人のメールアドレス。Cognito のユーザーになり、ログインのコードが届く。"
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.owner_email))
    error_message = "メールアドレスの形にする。"
  }
}

variable "ses_from_email" {
  description = <<-EOT
    ログインのコードを Amazon SES から送るときの、送信元のメールアドレス。空なら Cognito の既定の送信を使う。
    AWS のドキュメントは「メールのコードでのログインには SES の設定が要る」と書いている。
    既定の送信で apply が失敗する、またはコードが届かない場合に、owner_email と同じアドレスを入れる（README.md 参照）。
  EOT
  type        = string
  default     = ""
}

variable "cognito_domain_prefix" {
  description = "Cognito のログイン画面のドメインの先頭部分。リージョンの中で一意にする。空なら <name>-<アカウントID> を使う。"
  type        = string
  default     = ""
}

variable "passkey_enabled" {
  description = <<-EOT
    パスキーでのログインを有効にするか。
    パスキーの設定は、Cognito のドメインができたあとでないと受け付けられない。
    1 回目の apply は false のまま行い、そのあと true にして 2 回目の apply を行う。
  EOT
  type        = bool
  default     = false
}

variable "protect_from_destroy" {
  description = <<-EOT
    true の間は、ページ（S3）、ユーザー（Cognito）、既読とピン（DynamoDB）を terraform destroy で消せない。
    すべて消すときは、false にして apply してから destroy する。
  EOT
  type        = bool
  default     = true
}

variable "log_retention_days" {
  description = "Lambda のログを残す日数。"
  type        = number
  default     = 7
}
