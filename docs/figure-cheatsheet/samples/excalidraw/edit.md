# SVG を Excalidraw で編集して戻す

手元の図を変換し、Excalidraw で箱や文字を動かして、編集情報を含む SVG として配る。AI は同じファイルの要素 ID を使ってラベルを修正できる。

**変換前の原稿を残す。** 変換時にはフォント、矢尻、曲線などの近似が起こる。人が編集した後は、返ってきたファイルを次の入力に使う。元の SVG から作り直すと、人の編集は入らない。

## 使い方

検査と編集には [mizchi/excalictl](https://github.com/mizchi/excalictl) を使う。`just setup` は [justfile](justfile) で指定したコミットを GitHub から取得し、比較用の依存と一緒に `.tools/excalidraw` に入れる。

Node.js 24.11 以上、pnpm 12、just を用意し、`explainer` のルートから実行する。

```sh
pnpm install --ignore-scripts
pnpm exec playwright install chromium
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

## 原稿のまま一部を直す

通常の SVG を編集する場合は `patch` で操作の配列を適用する。手で調整した結果を原稿に戻す場合は `sync` に元の SVG と GUI で保存したファイルを渡す。改名と矩形の移動を反映し、色や構造など復元できない変更があれば中止する。

```sh
printf '%s\n' '[["text","fix","修正する"]]' > rename.json
node "$cli" patch "$sample/loop.svg" rename.json renamed.svg --strict
node "$cli" sync "$sample/loop.svg" reviewed.excalidraw synced.svg
```

ほかに `move`、`insert`、`add`、`place` がある。`layout` で `data-right-of` や `data-below` を解決して、既存の箱を保ったまま配置できる。[使い方と制限](https://github.com/mizchi/excalictl#readme)、[注文処理の図](https://github.com/mizchi/excalictl/blob/main/examples/service.svg)、[操作の例](https://github.com/mizchi/excalictl/blob/main/examples/change.json) を参照。

`validate` は出力ファイルを作らず、変換と読み戻しまで試す。図の保存先は新規の `.svg` または `.excalidraw` にする。`--text` には文字の ID または箱の ID を指定する。回転、ロック、折り返しのある文字や、箱に収まらない変更は GUI で扱う。

## AI が書いた原稿と人の編集を合わせる

最初に [簡略原稿](loop.compact.svg) を変換し、同じ `base.excalidraw` から人と AI がそれぞれ作業を始める。人が箱を移動した結果を `human.excalidraw` に保存する。

```sh
node "$cli" convert "$sample/loop.compact.svg" base.excalidraw --profile compact --strict
node "$cli" edit base.excalidraw ai.svg --text 'fix=修正する' --strict
node "$cli" diff base.excalidraw ai.svg
node "$cli" merge base.excalidraw human.excalidraw ai.svg combined.svg --strict
```

`diff` と `merge` はシーン入り SVG と Excalidraw JSON を受け取る。要素 ID をキーに属性を比較し、生成時刻、乱数、バージョン等を無視する。文字の x は揃え位置で比較する。箱を横に動かす変更と、その箱のラベルを改名する変更を同時に反映できる。同じ属性を別々の値に変更した場合や削除と編集が重なった場合は、衝突を報告して保存を止める。結合後の配置の良し悪しや、新しい辺の経路は目視でも確認する。

簡略原稿は変換前にブラウザで開いても箱や矢印が表示されない。次の規則は `--profile compact` を付けたときだけ使う。

- ルートは `<svg xmlns="http://www.w3.org/2000/svg">`。直下の `<text id="api" x="100" y="50">API</text>` は中心 (100, 50)、168 × 56 の箱と中央ラベルになる。`fill` は箱の色。ID のない文字は独立した注記になる。
- 寸法を変えるときは `<g id="api" transform="translate(100 50)"><rect width="120" height="60"/><text>API</text></g>` と書く。この場合、座標は左上を表す。
- `<path data-edge="api->db"/>` で箱の端を結ぶ。`data-via="370,102 150,102"` で通過点を指定できる。自動の障害物回避はない。

## Mermaid や D2 が出力した SVG を取り込む

```sh
node "$cli" convert docs/figure-cheatsheet/figures/loop.svg imported.svg --profile import
node "$cli" edit imported.svg revised.svg --text 'fix=修正する' --strict
node "$cli" convert revised.svg revised.mmd
node "$cli" convert revised.svg revised.d2
```

`--profile import` はこのリポジトリの Mermaid フローチャート、D2、Vega の生成 SVG と単色パスを重ねたアイコンで試した。Mermaid と D2 の SVG に残った ID と座標から接続を復元する。生成元のバージョンや図の種類によっては取り込めない。元の CSS、マスク、グループや装飾には近似や欠落がある。アイコンの内部まで編集できない場合は、対応する基本図形とパスから PNG を生成して埋め込み、対象 ID を警告する。シーケンス図の矢印はライフラインに追従しない。

逆方向の `.mmd` と `.d2` はラベル付き長方形と接続済みの有向辺から新規作成する。辺に対応する `辺ID.caption` のラベルも出力する。独立した注記、画像、入れ子の ID、未対応記号がある場合は中止する。配置、スタイル、辺の ID は失われるため常に警告する。座標を残したい作業にはシーン入り SVG を使う。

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
| Excalidraw | v2 JSON または [v2 シーン入り SVG](https://github.com/excalidraw/excalidraw/blob/v0.18.1/packages/excalidraw/scene/export.ts#L329-L346)。長方形、楕円、ひし形、線、通常の矢印、文字、制限付きの PNG。リンク、フレーム、直角コネクタ、独自の追加属性は対象外 |

通常の SVG の文字は独立したテキストになる。箱と一緒に動かしたい場合は `<g data-node="a">` の中に `rect` と `text` を 1 つずつ置く。矢印には `data-edge="a->b"` と `marker-end="url(#tip)"` を付ける。図形の ID と矢印の両端を照合し、離れすぎた端は拒否する。接続先を明示していない矢印は自動で箱に結び付けない。

通常の SVG ではスクリプト、イベント属性、外部参照、CSS、画像、`foreignObject`、DTD、未対応の変換は拒否する。`--profile import` は生成図の CSS を適用せず、位置や形状を読み取る。SVG の XML は表示用 DOM に挿入せず、通信を遮断した Playwright で解析する。入力と展開後のシーンは各 2 MiB 以下、編集対象は 500 要素以下。シーンに埋め込む PNG は 512 × 512px 以下、32ファイルまで。検査はこの変換経路に対するもの。元のファイルを任意のページに埋め込む場合の安全性は保証しない。

## 確認方法

### CLI を別のプロジェクトから呼ぶ

`excalidraw.mjs` は入力パスを呼び出し元からの相対パスとして扱う。引数と標準入出力、終了コードは CLI に合わせる。実行ファイルの選択順は次のとおり。

1. `EXCALICTL_BIN` に指定した実行ファイル。空白を含むパスも指定できる。オプションは別の引数で渡す。
2. `EXCALICTL_ROOT` に指定したパッケージの `package.json` の `bin`。開発用チェックアウトでは最初に `just setup` を実行する。
3. 作業ディレクトリの `node_modules/.bin/excalictl`、作業ディレクトリとスキル配布元の `.tools/excalidraw/node_modules/.bin/excalictl`、PATH の順。

```sh
node skills/explainer/scripts/figure-check.mjs tests/figure-check/fixtures/good.svg --excalidraw --json report.json
```

図を検査するだけなら変換先ファイルは不要。`report.json` の `excalidraw.quality` で要素数や接続数を、`excalidraw.warnings` で変換時の変更を確認する。変換エラーなら検査は失敗する。通常の SVG、簡略原稿（`.compact.svg`）、D2・Mermaid・Vega-Lite の原稿に対応する。Mermaid や Vega-Lite の保存済み SVG が古いときは、原稿を確認してから `--write` で更新する。

JSON v1 に対応した CLI では各入力のうち1つを `-` にして標準入力から読める。終了コードと `ok` を確認し、失敗時は `error.code` で理由を判別する。このリポジトリの固定版ではファイル入力を使う。固定版では失敗時の JSON と `fidelity` は利用できない。

### 回帰テスト

CLI のテストに加え、SDK との往復比較では `EXCALICTL_ROOT` または固定版の公開ライブラリを使う。

```sh
just -f docs/figure-cheatsheet/samples/excalidraw/justfile test-editor
just -f docs/figure-cheatsheet/samples/excalidraw/justfile corpus
```

Excalidraw 0.18.1 の GUI で「直す」のラベルを変更し、箱を 50px 移動する。保存した SVG と JSON を再読込し、変更した文字、6 本の接続、移動した矢印の終点を確認する。通常 SVG の変換、警告と中止、表示とシーンのずれ、既存ファイルの保護も検査する。

`corpus` は固定サンプルに限り、変換前後を幅 375px で描画して比較する。`test-results/excalidraw/import/index.html` に比較画像、警告、ダウンロード用のファイルをまとめ、同じ場所に `report.json` を書く。画素差は白い背景と余白を含めて、RGB のいずれかが 32 を超えて変化した画素の割合。端末倍率や閾値が違うため、直書きと SDK の比較とは別の指標になる。

既存21件の初回計測では全件を再読込できた。簡略原稿は別に集計した。原本に空のパッチを適用するテストでは簡略原稿を含む22件すべてで入力と出力が一致した。

| `quality` | 既存21件の合計 | 数え方 |
|---|---:|---|
| `text` | 221 / 221 | 読み取った文字列と保存後の元テキストが一致した数。非表示の文字も含む |
| `connections` | 79 / 86 | 両端が図形に接続された矢印の数。シーケンス図の6本と包含関係図の1本は独立した矢印 |
| `editable` | 640 / 656 | 出力の画像以外の要素数。分割した線やラベルの背景も含む |
| `images` | 16 | PNG になった要素の ID。うち単体アイコン6件は図全体が画像1枚になる |

再読込後の警告がゼロでも、初回変換で発生した近似は残る。元図と初回の警告を保管する。
