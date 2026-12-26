# AWS の構成図

AWS のサービスどうしのつながりを示す図は、draw.io か Figma に用意されている AWS の図形で作る。規則は [roles/exhibits.md](roles/exhibits.md) の「AWS の構成図」にある。
図はファイルとして作業フォルダに置き、`html-report embed` でページに SVG として埋め込む。

## 元にする図を選ぶ

上から順に当てはめる。

1. `notes.md` に draw.io のファイル（`.drawio`、`.drawio.svg`）か Figma の図が書かれていれば、それを使う。作業フォルダに写してから使い、元のファイルは書き換えない。幅が足りない図と、縦長がない図は、写しを並べ直して作る。中身が `notes.md` の事実と違うときは、直さずに「返す内容」に書く。
2. なければ、draw.io の AWS の図形（`mxgraph.aws4`）で `.drawio` を新しく書く。

Figma の図は、図のフレームを SVG で書き出したものを使う。Figma につながる道具があればそれで書き出す。書き出せないときは、同じ内容を draw.io の図形で描き直し、そのことを「返す内容」に書く。

## 埋め込む

`figure` の中の、結論の一文の後ろに目印を置く。横長（`fig-wide`）と縦長（`fig-tall`）は、別のファイルにする。`|` の後ろは、図を見られない人に読み上げる説明。

```html
<!-- exhibit: E1 -->
<figure class="fig"><p class="claim">返事だけが Lambda を通り、ページは S3 から直接届く</p>
<!-- embed: fig-wide aws-wide.drawio | ブラウザから CloudFront を通り、S3 と Lambda に分かれる構成 -->
<!-- embed: fig-tall aws-tall.drawio | ブラウザから CloudFront を通り、S3 と Lambda に分かれる構成 -->
</figure>
```

```bash
html-report embed <作業フォルダ>/exhibits.html
```

目印の後ろに SVG が入る。図を直すときは `.drawio` を直して、同じコマンドをもう一度実行する。埋め込まれた SVG は長いので、開かず、手でも直さない。

- draw.io のファイルの書き出しには、Chrome と `curl` を使う。初回だけ、draw.io の図形のデータ（約 9 MB）を GitHub から取る。
- 「draw.io にない図形がある」と出たら、図形の名前が違う。一緒に出る近い名前から選ぶ。
- 「図の幅が …」と出たら、縮めずに並べ直す。

## draw.io のファイルの書き方

- 座標の範囲は、横長が幅 860 以内、縦長が幅 340 以内。ラベルのはみ出しも幅に入る。
- アイコンは 56 × 56。下に 2 行のラベルを置くので、上下の間隔は 150 以上、左右の間隔は 180 以上あける。
- ラベルは `html=0` で書き、改行は `&#10;`。1 行目に製品名、2 行目に役割を書く。文字は 13、矢印の名前は 12。
- 矢印は `edgeStyle=orthogonalEdgeStyle` で、出る辺と入る辺を `exitX` などで決める。名前には、流れるものを書く。
- 縦長の図は、アイコンを左に 1 列で積み、ラベルを右に置く（`labelPosition=right;verticalLabelPosition=middle;verticalAlign=middle;align=left;spacingLeft=8;`）。矢印の名前が線に重なるときは、`align=left;spacingLeft=6;` で線の右に寄せる。
- 1 つ飛ばす矢印は、列の左の余白を通す（`exitX=0;exitY=0.5;entryX=0;entryY=0.5;`）。
- 囲みは `mxgraph.aws4.group` を使い、アイコンより先に書く。縦長の図では、題を右に寄せて（`align=right;spacingRight=10;`）、左の列の矢印と重ねない。囲みの外から入る矢印は、囲みの線が名前に重ならないように、囲みの上に 70 以上あけ、矢印の `mxGeometry` に `x="-0.3"` を付けて名前を始点側に寄せる。

### 見本（横長）

```xml
<mxfile><diagram id="aws" name="AWS"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="cloud" value="AWS Cloud" style="html=0;fontSize=13;shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_aws_cloud_alt;strokeColor=#232F3E;fillColor=none;verticalAlign=top;align=left;spacingLeft=30;fontColor=#232F3E;" vertex="1" parent="1"><mxGeometry x="200" y="0" width="650" height="300" as="geometry"/></mxCell>
<mxCell id="browser" value="ブラウザ" style="html=0;fontSize=13;fontColor=#232F3E;verticalLabelPosition=bottom;verticalAlign=top;align=center;aspect=fixed;strokeColor=none;fillColor=#232F3D;shape=mxgraph.aws4.client;" vertex="1" parent="1"><mxGeometry x="30" y="120" width="56" height="56" as="geometry"/></mxCell>
<mxCell id="cf" value="Amazon CloudFront&#10;署名を検証" style="html=0;fontSize=13;fontColor=#232F3E;verticalLabelPosition=bottom;verticalAlign=top;align=center;aspect=fixed;strokeColor=#ffffff;fillColor=#8C4FFF;shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.cloudfront;" vertex="1" parent="1"><mxGeometry x="290" y="120" width="56" height="56" as="geometry"/></mxCell>
<mxCell id="s3" value="Amazon S3&#10;ページと一覧" style="html=0;fontSize=13;fontColor=#232F3E;verticalLabelPosition=bottom;verticalAlign=top;align=center;aspect=fixed;strokeColor=#ffffff;fillColor=#7AA116;shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.s3;" vertex="1" parent="1"><mxGeometry x="560" y="120" width="56" height="56" as="geometry"/></mxCell>
<mxCell id="e1" value="HTTPS" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=0;fontSize=12;fontColor=#232F3E;strokeColor=#232F3E;endArrow=block;endFill=1;labelBackgroundColor=#ffffff;exitX=1;exitY=0.5;entryX=0;entryY=0.5;" edge="1" parent="1" source="browser" target="cf"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="e2" value="GET ページ" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=0;fontSize=12;fontColor=#232F3E;strokeColor=#232F3E;endArrow=block;endFill=1;labelBackgroundColor=#ffffff;exitX=1;exitY=0.5;entryX=0;entryY=0.5;" edge="1" parent="1" source="cf" target="s3"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>
```

## 図形の名前と色

サービスは `shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.<名前>;strokeColor=#ffffff;fillColor=<色>;`。色は draw.io の標準の色で、変えない。

| 分類 | `fillColor` | 名前 |
| --- | --- | --- |
| コンピューティング、コンテナ | `#ED7100` | `lambda`、`ec2`、`ecs`、`eks`、`fargate`、`ecr`、`batch`、`app_runner` |
| ストレージ | `#7AA116` | `s3`、`elastic_file_system` |
| データベース | `#C925D1` | `dynamodb`、`rds`、`aurora`、`elasticache` |
| ネットワーク、分析 | `#8C4FFF` | `cloudfront`、`route_53`、`elastic_load_balancing`、`vpc`、`transit_gateway`、`kinesis`、`athena`、`glue`、`elasticsearch_service`（OpenSearch） |
| アプリケーションの統合、管理 | `#E7157B` | `api_gateway`、`sqs`、`sns`、`eventbridge`、`step_functions`、`cloudwatch_2`、`cloudtrail`、`systems_manager`、`cloudformation` |
| セキュリティ | `#DD344C` | `cognito`、`identity_and_access_management`、`secrets_manager`、`key_management_service`、`waf` |
| AI | `#01A88D` | `bedrock`、`bedrock_agentcore`、`sagemaker` |

利用者の端末は `shape=mxgraph.aws4.client;strokeColor=none;fillColor=#232F3D;`。

囲みは `shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.<名前>;fillColor=none;`。

| 囲み | 名前 | `strokeColor` | 線 |
| --- | --- | --- | --- |
| AWS Cloud | `group_aws_cloud_alt` | `#232F3E` | 実線 |
| アカウント | `group_account` | `#CD2264` | 実線 |
| リージョン | `group_region` | `#00A4A6` | 破線（`dashed=1`） |
| VPC | `group_vpc2` | `#8C4FFF` | 実線 |
| オンプレミス | `group_on_premise` | `#7D8998` | 実線 |
