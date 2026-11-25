# 署名付き Cookie の鍵。
#
# 秘密鍵で署名するのは認証用の Lambda（functions/auth）、公開鍵で検証するのは CloudFront。
#   秘密鍵 → Parameter Store（SecureString）。Lambda が実行時に読む
#   公開鍵 → CloudFront の公開鍵とキーグループ。ディストリビューションの trusted_key_groups に指定する
#
# 注意: tls_private_key で作った秘密鍵は、Terraform の state にも平文で入る。
# state を置く S3 バケットを読める人は、この鍵で Cookie を作れる。state のバケットは非公開にしておく。

resource "tls_private_key" "signing" {
  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "aws_cloudfront_public_key" "signing" {
  name        = "${var.name}-signing"
  comment     = "Verifies the signed cookies of ${var.name}"
  encoded_key = tls_private_key.signing.public_key_pem
}

resource "aws_cloudfront_key_group" "signing" {
  name    = "${var.name}-signing"
  comment = "Trusted keys for the signed cookies of ${var.name}"
  items   = [aws_cloudfront_public_key.signing.id]
}

locals {
  # パラメータの名前は、リソースを参照せずに文字列で決める。
  # Lambda の環境変数と IAM ポリシーがこの名前だけに依存するので、依存の循環が起きない（README.md 参照）。
  private_key_parameter = "/${var.name}/cloudfront/private-key"
  config_parameter      = "/${var.name}/config"
  parameter_arn_prefix  = "arn:aws:ssm:${var.region}:${local.account_id}:parameter"
}

resource "aws_ssm_parameter" "private_key" {
  name        = local.private_key_parameter
  description = "Private key that signs the cookies of ${var.name}"
  type        = "SecureString"
  value       = tls_private_key.signing.private_key_pem
}
