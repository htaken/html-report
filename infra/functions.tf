# Lambda 2 つと、既読とピンを保存するテーブル。
#   auth  ログインさせて署名付き Cookie を発行する（functions/auth）
#   api   既読とピンを DynamoDB に保存する（functions/api）
#
# どちらも Function URL で公開するが、認証を AWS_IAM にして、呼べるのを CloudFront だけに絞る（cdn.tf の権限）。

locals {
  functions = {
    auth = {
      source_dir = "${path.module}/../functions/auth"
      environment = {
        PRIVATE_KEY_PARAMETER = local.private_key_parameter
        CONFIG_PARAMETER      = local.config_parameter
        OWNER_EMAIL           = var.owner_email
        KEY_PAIR_ID           = aws_cloudfront_public_key.signing.id
        COGNITO_ORIGIN        = local.cognito_origin
        PASSKEY_ENABLED       = tostring(var.passkey_enabled)
      }
    }
    api = {
      source_dir = "${path.module}/../functions/api"
      environment = {
        TABLE_NAME = aws_dynamodb_table.state.name
      }
    }
  }
}

# コードを zip にまとめる。依存パッケージはない（AWS SDK は Lambda の実行環境に入っているものを使う）。
data "archive_file" "function" {
  for_each = local.functions

  type        = "zip"
  source_dir  = each.value.source_dir
  output_path = "${path.module}/.build/${each.key}.zip"
}

# ロググループを先に作り、保存期間を決める。Lambda に作らせると、期限なしで残り続ける。
resource "aws_cloudwatch_log_group" "function" {
  for_each = local.functions

  name              = "/aws/lambda/${var.name}-${each.key}"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "function" {
  for_each = local.functions

  name               = "${var.name}-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "logs" {
  for_each = local.functions

  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.function[each.key].arn}:*"]
  }
}

resource "aws_iam_role_policy" "logs" {
  for_each = local.functions

  name   = "logs"
  role   = aws_iam_role.function[each.key].id
  policy = data.aws_iam_policy_document.logs[each.key].json
}

# auth が読めるのは、秘密鍵と設定の 2 つのパラメータだけ。
data "aws_iam_policy_document" "auth_parameters" {
  statement {
    actions = ["ssm:GetParameter"]
    resources = [
      "${local.parameter_arn_prefix}${local.private_key_parameter}",
      "${local.parameter_arn_prefix}${local.config_parameter}",
    ]
  }
}

resource "aws_iam_role_policy" "auth_parameters" {
  name   = "parameters"
  role   = aws_iam_role.function["auth"].id
  policy = data.aws_iam_policy_document.auth_parameters.json
}

# api ができるのは、このテーブルの読み書きだけ。
data "aws_iam_policy_document" "api_table" {
  statement {
    actions   = ["dynamodb:Query", "dynamodb:PutItem", "dynamodb:DeleteItem"]
    resources = [aws_dynamodb_table.state.arn]
  }
}

resource "aws_iam_role_policy" "api_table" {
  name   = "table"
  role   = aws_iam_role.function["api"].id
  policy = data.aws_iam_policy_document.api_table.json
}

resource "aws_lambda_function" "function" {
  for_each = local.functions

  function_name = "${var.name}-${each.key}"
  role          = aws_iam_role.function[each.key].arn

  runtime       = "nodejs22.x"
  architectures = ["arm64"]
  handler       = "index.handler"
  memory_size   = 256
  timeout       = 15

  filename         = data.archive_file.function[each.key].output_path
  source_code_hash = data.archive_file.function[each.key].output_base64sha256

  environment {
    variables = each.value.environment
  }

  depends_on = [aws_cloudwatch_log_group.function, aws_iam_role_policy.logs]
}

resource "aws_lambda_function_url" "function" {
  for_each = local.functions

  function_name      = aws_lambda_function.function[each.key].function_name
  authorization_type = "AWS_IAM"
}

# 既読とピン。利用者は本人 1 人なので、パーティションキーは固定の "STATE"（functions/api/handler.mjs 参照）。
resource "aws_dynamodb_table" "state" {
  name         = var.name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  deletion_protection_enabled = var.protect_from_destroy

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }
}
