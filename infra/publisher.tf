# html-report publish と html-report inbox が使う IAM ユーザー。
#
# ルートユーザーの aws login は 12 時間で切れ、ルートユーザーはログインが続く長さを変えられない。
# IAM ユーザーは、この長さを 1 時間から 90 日の間で設定できる
# （https://docs.aws.amazon.com/IAM/latest/UserGuide/id_users_signin-duration.html）。
# 公開には、このユーザーでログインしたプロファイル（var.publish_profile）を使う。
#
# Terraform が作るのはユーザーと権限まで。パスワード、MFA、ログインが続く長さは手で設定する
# （README.md の「公開用のログイン」）。Terraform でパスワードを作ると、state にパスワードが残るため。

resource "aws_iam_user" "publisher" {
  name = "${var.name}-publisher"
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

# IAM ユーザーが aws login を使うのに要る権限
# （https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html の Prerequisites）。
resource "aws_iam_user_policy_attachment" "publisher_login" {
  user       = aws_iam_user.publisher.name
  policy_arn = "arn:aws:iam::aws:policy/SignInLocalDevelopmentAccess"
}
