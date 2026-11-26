# html-report publish と html-report inbox が使う IAM ユーザー。
#
# 公開のたびに管理用のログインを要らなくするため、このユーザーのアクセスキーを使う。
# 公開には、キーを入れたプロファイル（var.publish_profile）を使う。
#
# Terraform が作るのはユーザーと権限まで。キーは手で作る（README.md の「公開用のアクセスキー」）。
# Terraform でキーを作ると、state に秘密の値が残るため。

resource "aws_iam_user" "publisher" {
  name = "${var.name}-publisher"

  # キーは Terraform の外で作るので、true にしておかないと、キーのあるユーザーを destroy できない。
  force_destroy = true
}

data "aws_iam_policy_document" "publisher" {
  # publish と sync が読み書きするのは、ページと一覧だけ（skills/html-report/scripts/publish.mjs の putS3）。
  # 画面のファイル（index.html、app/*、public/*）は書けない。
  statement {
    sid     = "ReadWritePages"
    actions = ["s3:GetObject", "s3:PutObject"]
    resources = [
      "${aws_s3_bucket.site.arn}/data/list.json",
      "${aws_s3_bucket.site.arn}/pages/*",
    ]
  }

  # ListBucket がないと、S3 は存在しないキーに 404 の代わりに 403 を返す。
  # publish は、一覧がまだないことを 404 で見分ける（publish.mjs の readRemoteList）。
  statement {
    sid       = "ListForNotFound"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.site.arn]
  }

  # inbox が読み書きするのは、pk が INBOX の行だけ（skills/html-report/scripts/inbox.mjs）。
  # 既読とピンの行（pk が利用者の ID）には触れない。
  statement {
    sid       = "ReadMarkInbox"
    actions   = ["dynamodb:Query", "dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.state.arn]

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "dynamodb:LeadingKeys"
      values   = ["INBOX"]
    }
  }
}

resource "aws_iam_user_policy" "publisher" {
  name   = "publish"
  user   = aws_iam_user.publisher.name
  policy = data.aws_iam_policy_document.publisher.json
}
