# SVG を Excalidraw で編集して戻す

手元の図を変換し、Excalidraw で箱や文字を動かして、編集情報を含む SVG として配る。AI は同じファイルの要素 ID を使ってラベルを修正できる。

**変換前の原稿を残す。** 変換時にはフォント、矢尻、曲線などの近似が起こる。人が編集した後は、返ってきたファイルを次の入力に使う。元の SVG から作り直すと、人の編集は入らない。

## 使い方

リポジトリのルートで Node 24 以上、pnpm、just、プロジェクトの Playwright と Chromium を使う。初回は `just setup` で比較用の依存を `.tools/excalidraw` に入れる。

```sh
sample=docs/figure-cheatsheet/samples/excalidraw
cli=skills/explainer/scripts/excalidraw.mjs
just -f "$sample/justfile" setup
node "$cli" validate "$sample/loop.svg"
node "$cli" convert "$sample/loop.svg" review.excalidraw
```

1. `review.excalidraw` を Excalidraw で開き、文字や箱を編集して `reviewed.excalidraw` に保存する。
2. 変更後の JSON から、表示と編集の両方に使える `reviewed.svg` を生成する。
3. AI が続けて変更するときは `validate` の `elements` で ID を確認する。次の例では `fix` に結び付いた文字を変更する。

```sh
node "$cli" convert reviewed.excalidraw reviewed.svg
node "$cli" validate reviewed.svg --strict
node "$cli" edit reviewed.svg final.svg --text 'fix=修正する' --strict
```

普通の SVG から直接、編集情報入り SVG を作ることもできる。

```sh
node "$cli" convert docs/formal-methods/figures/coverage.svg coverage.editable.svg
node "$cli" convert coverage.editable.svg coverage.excalidraw --strict
```

`validate` は出力ファイルを作らず、変換と読み戻しまで試す。`convert` と `edit` の出力先は新規の `.svg` または `.excalidraw` に限る。`--text` には文字の ID または箱の ID を指定する。回転、ロック、折り返しのある文字や、箱に収まらない変更は GUI で扱う。

## 警告と中止の違い

- **WARN** は変換で変わる対象と内容を示す。標準エラーに対象別の警告を、標準出力の JSON に `warnings` と要素一覧を出す。たとえば、塗りや角丸の近似、グループの展開、説明文の欠落、フォントの変更、接続先を特定できない矢印を知らせる。参照名がなければ `text[7]` のようにタグ名と文書内での要素番号を示す。
- **`--strict`** は警告が 1 件でもあれば終了コード 1 で中止し、ファイルを作らない。通常は警告があっても変換する。表示サイズを図形の範囲から再計算する場合も警告になる。
- **ERROR** は未対応の要素や属性、壊れた接続、復元できない編集データなど。変換できない図形を勝手に消して続行しない。終了コードは 1。
- **`preview` の警告** は、入力の表示部分と埋め込みシーンの再描画に差がある状態。余白や書式の差でも起こる。表示の `<text>` だけを修正しても、[公式の読み込み処理](https://github.com/excalidraw/excalidraw/blob/v0.18.1/packages/excalidraw/data/blob.ts#L46-L61) は埋め込みデータから文字を復元する。差があれば既定ではシーンを優先し、表示を作り直す。

## 変換できる範囲

| 入力 | 対応範囲 |
|---|---|
| 通常の SVG | SVG 名前空間、`rect`、`circle`、`ellipse`、単一行の `text`、`line`、`polyline`、`polygon`、単一サブパスの `path`（M L H V Q C Z と小文字）、`g`、平行移動。単色、数値座標。曲線は最大 8 分割して折れ線にする |
| 記号と接続 | ローカルの単一パスの `marker-end` は標準矢尻にする。`use` は [loop.svg](loop.svg) で使う箱と矢印の重ね描きに限定 |
| Excalidraw | v2 JSON または [v2 シーン入り SVG](https://github.com/excalidraw/excalidraw/blob/v0.18.1/packages/excalidraw/scene/export.ts#L329-L346)。長方形、楕円、ひし形、線、通常の矢印、文字。添付画像、リンク、フレーム、直角コネクタ、独自の追加属性は対象外 |

通常の SVG の文字は独立したテキストになる。箱と一緒に動かしたい場合は `<g data-node="a">` の中に `rect` と `text` を 1 つずつ置く。矢印には `data-edge="a->b"` と `marker-end="url(#tip)"` を付ける。図形の ID と矢印の両端を照合し、離れすぎた端は拒否する。接続先を明示していない矢印は自動で箱に結び付けない。

スクリプト、イベント属性、外部参照、CSS、画像、`foreignObject`、DTD、未対応の変換は拒否する。フォントを埋め込んだ SVG や、複雑な CSS を使う図は、元の `.excalidraw` があればそちらを使う。SVG の XML は表示用 DOM に挿入せず、通信を遮断した Playwright で解析する。入力と展開後のシーンは各 2 MiB 以下、編集対象は 500 要素以下。検査はこの変換経路に対するもの。元のファイルを任意のページに埋め込む場合の安全性は保証しない。

## 確認方法

```sh
just -f docs/figure-cheatsheet/samples/excalidraw/justfile test-editor
```

Excalidraw 0.18.1 の GUI で「直す」のラベルを変更し、箱を 50px 移動する。保存した SVG と JSON を再読込し、変更した文字、6 本の接続、移動した矢印の終点を確認する。通常 SVG の変換、警告と中止、表示とシーンのずれ、既存ファイルの保護も検査する。
