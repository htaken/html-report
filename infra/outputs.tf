output "site_url" {
  description = "サイトの URL。ここを開くとログインの画面へ進む。"
  value       = local.site_origin
}

output "bucket" {
  description = "ページを置くバケットの名前。"
  value       = aws_s3_bucket.site.id
}

output "distribution_id" {
  description = "CloudFront のディストリビューション ID。"
  value       = aws_cloudfront_distribution.site.id
}

output "cognito_login_domain" {
  description = "Cognito のログイン画面のドメイン。"
  value       = local.cognito_domain
}

# 公開コマンドの設定。次のコマンドで書き出す。
#   mkdir -p ~/.config/html-report
#   terraform output -raw html_report_config > ~/.config/html-report/config.json
output "html_report_config" {
  description = "html-report publish と html-report inbox の設定（~/.config/html-report/config.json の内容）。"
  value = jsonencode({
    target  = "s3"
    bucket  = aws_s3_bucket.site.id
    siteUrl = local.site_origin
    profile = var.publish_profile
    region  = var.region
    table   = aws_dynamodb_table.state.name
  })
}

output "publisher_user" {
  description = "公開用の IAM ユーザーの名前。パスワード、MFA、ログインが続く長さを設定する相手。"
  value       = aws_iam_user.publisher.name
}
