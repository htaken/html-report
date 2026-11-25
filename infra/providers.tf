provider "aws" {
  region  = var.region
  profile = var.profile

  # すべてのリソースに同じタグを付ける。コストの内訳と、消し忘れの確認に使う。
  default_tags {
    tags = {
      Project   = var.name
      ManagedBy = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
}
