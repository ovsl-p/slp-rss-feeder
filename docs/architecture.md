# 詳細設計

ソースの各ファイルが何を受け持つかを、記事1本が取り込まれてから Discord に届くまでの流れに沿って説明する。
例には、2026年12月9日の朝刊に載った実際の記事を使う。

セットアップと設定値の一覧は [README](../README.md) を参照。

## 全体像

常駐しないバッチジョブ。systemd timer が 7:20・11:50・17:50（日本時間）に `node dist/main.js` を起動し、1回分の処理を終えたら終了する。

```
Miniflux ──取得──▶ feeder DB ──採点(LLM)──▶ 選定 ──▶ 画像とリンク作成 ──▶ Discord
                      ▲                                            │
                      └──────── リアクションを読む（次回の起動時）─────┘
```

### コンテナとネットワーク

Miniflux と PostgreSQL は `docker-compose.yml` で常駐させる。ネットワークは2つ。

| ネットワーク | 入っているもの | 用途 |
| --- | --- | --- |
| `slp-rss-feeder_default`（compose が作る） | `miniflux`、`db` | Miniflux が PostgreSQL に接続する |
| `shared`（compose の外で作る） | `miniflux`、Hermes Agent（`/root/hermes` の compose） | Hermes Agent が `http://miniflux:8080` で Miniflux の API を呼ぶ |

- `db` は `shared` に入れない。`shared` 側のコンテナから PostgreSQL には届かない
- `shared` はどちらの compose も作っていないので、どちらを `docker compose down` しても消えない。片方だけで再起動できる
- `shared` を消してしまうと（`docker network rm` や、使うコンテナが止まっているときの `docker network prune`）、両方とも起動できなくなる。`docker network create shared` で作り直せば戻る
- バッチジョブはコンテナではなく VPS 上で動くので、`127.0.0.1:8080`（Miniflux）と `127.0.0.1:5432`（PostgreSQL）に接続する

スマホからは Tailscale Serve 経由で開く（Tailscale の中からだけ届く）。いまの割り当ては次のとおり。

| URL | 転送先 |
| --- | --- |
| `https://slp-vps.tailb54a86.ts.net` | Hermes Agent の Webapp（`127.0.0.1:9120`、Hermes mobile 用） |
| `https://slp-vps.tailb54a86.ts.net:8443` | Miniflux（`127.0.0.1:8080`） |
| `https://slp-vps.tailb54a86.ts.net:8443/favorites/` | お気に入りページ（`public/favorites/` のファイルをそのまま配信） |

ファイルは2種類に分けている。

| 種類 | ファイル | テスト |
| --- | --- | --- |
| 外部とやりとりする | `miniflux.ts` `llm.ts` `discord.ts` `db.ts` `render.ts` | `miniflux.ts` のスターだけ fetch を差し替えて確かめる。ほかは dry-run で確かめる |
| 入力から出力を計算するだけ | `config.ts` `rules.ts` `scoring.ts` `feedback.ts` `select.ts` `url.ts` `text.ts` `edition.ts` `format.ts` `digest-image.ts` `favorites.ts` `concurrency.ts` | `test/*.test.ts` |

外部 API を呼ばない部分は、ネットワークなしで結果を確かめられる。

## ファイル一覧

| ファイル | 役割 | 主な関数・クラス |
| --- | --- | --- |
| `main.ts` | 1回の起動で行う処理の順番。`--dry-run`、`--image-out`、`--favorites-out` の扱い | `run` `collectFeedback` `starLikedEntries` |
| `config.ts` | `.env` と `config.json` を読み、形を検査する | `loadEnv` `loadFeederConfig` `discordTargetFrom` |
| `db.ts` | feeder データベースの読み書きをすべて受け持つ | `FeederDb` |
| `miniflux.ts` | Miniflux の API から新着記事を取る。「良い」の記事にスターを付ける | `MinifluxClient.fetchEntries` `MinifluxClient.starEntry` |
| `text.ts` | HTML の除去、文字数での切り詰め、見出しの類似度 | `stripHtml` `truncate` `similarity` |
| `rules.ts` | タイトルの正規表現で煽り記事を、URL の正規表現で SNS の投稿を除外する | `matchBlockedTitle` `matchBlockedUrl` |
| `scoring.ts` | LLM への採点の指示文を作り、返事を検査する | `buildScoringMessages` `parseScore` |
| `llm.ts` | OpenAI 互換の Chat Completions API を呼ぶ | `ChatClient.completeJson` |
| `concurrency.ts` | 最大 N 件ずつ並列に処理する | `mapLimit` |
| `feedback.ts` | リアクションの集計とフィードごとの重み | `reactedNumbers` `feedWeights` `favoriteSources` |
| `select.ts` | 載せる記事を選ぶ。除外、まとめ、既出の話題、ひとこと枠 | `selectDigest` |
| `repeat.ts` | 既出の判定。LLM への指示文を作り、返事を判定にする | `buildRepeatMessages` `parseRepeatResult` |
| `url.ts` | 同じ記事を指す URL を同じ文字列にそろえる。リンク用に追跡用のパラメータを外す | `normalizeUrl` `stripTracking` |
| `edition.ts` | 起動時刻から朝刊・昼刊・夕刊を決める | `editionFor` `nextDeliveryLabel` |
| `favorites.ts` | 「良い」が付いた記事の一覧ページ（HTML）を、`templates/favorites.html` に記事のデータを埋めて作る | `renderFavoritesPage` |
| `format.ts` | Discord に送る文章（リンク一覧、0件の1行、代替テキストなど）とリンク先 | `orderItems` `linkUrl` `formatLinks` `formatDigest` `formatEmpty` `formatAltText` |
| `digest-image.ts` | 新聞風の画像の設計図（要素の木）を組み立てる | `buildDigestImage` `splitColumns` |
| `render.ts` | 設計図を PNG にする | `loadFonts` `renderPng` |
| `discord.ts` | Discord への送信、リアクションの付与と読み取り | `postToDiscord` `addReactions` `fetchReactions` `fetchBotUserId` |

## 処理の流れ

`main.ts` の `run()` が次の順に呼び出す。

### 0. 設定とデータベースの準備

- `config.ts` の `loadEnv` が環境変数（API キー、DB の URL、Discord の送り先など）を、`loadFeederConfig` が `config.json` を読む。どちらも zod で形を検査し、たとえば `"maxItems": 30` のように上限（20）を超える値があれば起動時に止まる
- `discordTargetFrom` が送り先を Webhook か Bot に決める。両方が設定されていたり、Bot の設定が片方だけだったりすると例外にする
- `db.ts` の `migrate()` が、表がなければ作り、足りない列を足す

### 1. 取り込み（miniflux.ts、text.ts、rules.ts）

- `fetchEntries` が、前回取り込んだ最後の記事 ID より後で、公開が `lookbackHours` 以内の記事を Miniflux から取る（1回に最大1000件）。フィードを追加した直後に Miniflux に入る過去の記事は取り込まない
- `stripHtml` で本文の HTML タグを外し、`truncate` で1200字に切って `entries` に保存する
- `matchBlockedTitle` がタイトルを `rules.blockTitlePatterns` の正規表現と照らし、当たったら `blocked_by` にそのパターンを記録する。除外した記事は LLM に送らない
- タイトルに当たらなければ、`matchBlockedUrl` が元記事の URL を `rules.blockUrlPatterns` と照らす。既定では SNS の投稿（X・Bluesky・Threads・Mastodon・Misskey）の URL に当て、`blocked_by` に `url:` を付けたパターンを記録する
  - 例: Hacker News に載った `https://twitter.com/GergelyOrosz/status/2131474363119800642`（IBM が HashiCorp のインシデントの発信を止めたという投稿）は、配信に載ったあと、真偽を確かめられないとして外すことにした
  - 理由: 裏付けのない主張が多く、真偽を毎回確かめるのは負担になる。大事な話なら、あとでニュースサイトやブログが記事にし、既出の判定で続報として載る
  - プロフィールのページ（`https://x.com/someone`）は外さず、投稿そのものの URL だけに当てる

除外の例: 「本当に使い続けている無料Windowsソフト10選」は `\d+\s*選` に当たる。

取り込んだ記事の例:

| entry_id | source | title |
| --- | --- | --- |
| 125 | Publickey | PostgreSQLの大規模処理を支えるコネクションプーリング、ロードバランシング、ヘルスチェックなどを統合した「PG Proxy」、Datadogがオープンソースで公開 |

### 2. 採点（scoring.ts、llm.ts、concurrency.ts）

- `buildScoringMessages` が指示文を作る。`config.json` の `interests` と `topics`、採点の基準、記事のタイトルと本文の抜粋（800字）を入れ、JSON だけで返すよう頼む
- `ChatClient.completeJson` が LLM に送る。`mapLimit` で `LLM_CONCURRENCY` 件ずつ並列に送る
- `parseScore` が返事を検査する。点数は0〜10に収め、知らない話題 ID は `other` に、要約は120字までにする
- 失敗した記事は `score_error` に理由を残し、次回の起動で採点し直す

採点の結果（entry 125）:

```json
{ "relevance": 9, "quality": 7, "clickbait": 2, "topic": "infra",
  "headline": "DatadogがPostgreSQLプロキシ「PG Proxy」をオープンソース公開",
  "summary": "DatadogがGo製のPostgreSQLプロキシを公開。コネクションプーリング、ロードバランシング、ヘルスチェック、認証フックを統合した内容と用途がわかる。" }
```

画像とリンク一覧には、元のタイトルではなくこの `headline` を使う。

| 項目 | 意味 |
| --- | --- |
| relevance | 読者の関心にどれだけ合うか。選定の主な基準 |
| quality | 関心と切り離した、記事そのものの読む価値。ひとこと枠の基準 |
| clickbait | 見出しの煽りの強さ。`maxClickbait` を超えると除外 |

### 3. フィードバック（feedback.ts、discord.ts、miniflux.ts）

Bot で送っているときだけ行う。

- `main.ts` の `collectFeedback` が、`collectDays` 日以内の配信について `fetchReactions` でリアクションを読み、`saveFeedback` で `digest_items` の `liked` と `disliked` に記録する
- `reactedNumbers` は、リアクションの一覧を番号の一覧に変える。Bot 自身が付けた分（`me`）は数から引く。例: 3️⃣ に Bot とあなたの2件 → `[3]`
- Bot を切り替える前の配信は、前の Bot が番号のリアクションを付けている。`fetchReactions` で送り主を、`fetchBotUserId` でいまの Bot の ID を調べ、送り主が別の Bot なら、その分も1つずつ引く
- `feedWeights` は、`windowDays` 日以内の記録から、フィードごとの重みを `(良い − いまいち) × weightPerVote` で計算し、±`maxWeight` に収める。例: 「良い」2つ、「いまいち」0 → +1.0
- `favoriteSources` は「良い」が多いソースの上位2つ。画像の奥付に出す
- `starLikedEntries`（`main.ts`）は、「良い」が付いていて `entries.starred_at` が空の記事に、`starEntry` で Miniflux のスターを付ける。あとで Miniflux の「スター付き」で見返せる
  - Miniflux の API はスターを切り替える（付いていれば外す）ので、`starEntry` は先に記事を読み、付いていないときだけ切り替える
  - 付け終えたら `starred_at` に時刻を入れ、二度と触らない。Miniflux の画面でスターを外しても付け直さず、「良い」を外してもスターは外さない
  - Miniflux から消えていた記事（404）も、付け終えた扱いにする
  - dry-run では付けず、対象の件数だけログに出す。`feedback.starLiked` を false にすると付けない
- 続けて、「良い」が付いた記事を `db.likedEntries` で読み、`renderFavoritesPage` でお気に入りページを作って `favorites.outputPath`（既定 `public/favorites/index.html`）に書く
  - ページは1枚の HTML で、記事のデータ（見出し・要約・話題・ソース・URL・配信日時）を JSON で埋め込んでいる。号や番号は埋め込まない
  - 検索（見出し・要約・ソース）、話題の絞り込み、月の切り替えは、ページの JavaScript が行う。条件は `?q=検索語&t=話題&m=2026-12` のように URL に残すので、再読み込みや共有をしても同じ表示になる（以前の `#m-2026-12` も読める）
  - 記事は月ごとに新しい順で30件ずつ出し、「残り N件を表示」で続きを出す。その月を出し切ると、条件に合う記事がある前の月へ進むボタンを出す
  - 1行全体が元記事へのリンク。見出しは LLM が作った中立な見出し。同じ記事が何度か載っていたら、最初の配信の日付で出す
  - 書きかけのファイルを配信しないよう、別名で書いてから置き換える
  - dry-run では書かない。`--favorites-out <パス>` を付けたときだけ、dry-run でもそこに書く（見た目の確認用）
  - 見た目は `templates/favorites.html` で変える。ダイジェスト画像と同じ配色（青緑のアクセント）とフォントで、ダークモードにも対応する。件数のバッジや区切り文字など、操作に要らない表示は置かない

### 4. 選定（select.ts、repeat.ts、url.ts、text.ts）

`selectDigest` が、まだ配信していない `lookbackHours` 以内の記事から選ぶ。`main.ts` は既出の判定のために2回呼ぶ（後述）。

1. ルールに当たった記事と、煽り度が `maxClickbait` を超える記事を除外する。採点に失敗した記事は次回に回す
2. 関心度にフィードの重みを足した値の高い順に並べる
3. 同じ話題の記事を1件にまとめる。次のどれかに当てはまれば、先に並んだ記事の「関連 +N件」にする
   - `normalizeUrl` でそろえた URL が同じ
   - 見出しの類似度（`similarity`）が `duplicateThreshold` 以上
   - 元のタイトルの類似度が `duplicateThreshold` 以上
4. 既出の話題を外す（`repeat.enabled` のとき）。`repeat.recentDays` 日以内に配信した記事（`db.recentItems`）と比べる
   - URL が同じ記事は外す
   - LLM の判定（後述）で「既出」なら外し、「続報」なら `followUp` の印を付けて残す。「今回の候補のうち上の記事と同じ出来事」なら、その記事の「関連 +N件」にまとめる
   - LLM の判定がない記事のうち、見出しかタイトルの類似度が `duplicateThreshold` 以上のものは外す（LLM が使えないときの代わり）
5. 値が `minRelevance` 以上の記事から `maxItems` 本取る（`pickMain`）。次の順で選ぶ
   1. 各話題（「other」を除く）から `minPerTopic` 本ずつ、値の高い記事を先に選ぶ
   2. 残りの枠を値の高い順に埋める。同じ話題は `maxPerTopic` 本まで
   3. それでも枠が余れば、上限で外した記事を値の高い順に足す
6. ひとこと枠: 値が `minRelevance` に届かない記事のうち、質が `wildcard.minQuality` 以上で最も高い1本を最後に加える。このときは 5. を `maxItems − 1` 本にし、合計を `maxItems` 本に保つ

**既出の判定（repeat.ts）**: `main.ts` は1回目の `selectDigest` が返す `toJudge`（値の高い順に `maxItems` の2倍までと、ひとこと枠の候補）を LLM に渡す。

- `buildRepeatMessages` が、直近に配信した記事の見出し（r1, r2, …）と候補の見出し・要約（c1, c2, …）を並べ、候補ごとに `sameAs`（同じ出来事の id）と `followUp`（新しい事実が中心か）を JSON で答えさせる
- `parseRepeatResult` が返事を記事 ID ごとの判定（`new` / `repeat` / `sameAs`）にする。存在しない id や、下に並ぶ候補を指す `sameAs` は `new` として扱う
- 判定を `judgments` に渡して、`selectDigest` をもう一度呼ぶ。LLM の呼び出しに失敗したら、1回目の結果（URL と類似度だけで外したもの）で続ける

例: 12月10日の昼刊では「HashiCorpがHCP Terraform環境への不正アクセスを検知」が、同じ日の朝刊の「HashiCorp、HCP Terraformへの不正アクセスを公表」と同じ出来事なのに載った（見出しの類似度は0.70）。12月9日の朝刊の「HashiCorpのCI侵害を受け、Terraform利用者が取るべき対応を解説」と「HashiCorpがCIシステムへの侵害を公表、セキュリティ更新を告知」は類似度0.19で、文字の比較だけでは見分けられない。これらを外したり、続報として残したりするのが既出の判定の役目

ひとこと枠の例: 「Zoom独自の映像コーデックにゼロデイRCEを発見した調査記録」は関心度4で基準に届かないが、質が8なので選ばれた。

フィードバックを受け付けるときは、リアクション（🔟まで）で評価できるよう、`main.ts` が `maxItems` を10までに抑える。

**normalizeUrl** は、`www.`、末尾の `/`、`#` 以降、追跡用のパラメータ（`utm_*` `fbclid` `gclid` `ref` など）を除き、残りのパラメータを並べ替える。

```
https://www.example.com/post/?utm_source=x&b=2&a=1#top
→ example.com/post?a=1&b=2
```

**similarity** は、記号と空白を除いた文字列を2文字ずつの組に分け、共通する組の割合（Jaccard 係数、0〜1）を返す。日本語でも単語に分けずに比べられる。
言い回しが大きく違うと、同じ出来事でもまとまらない。2026年12月9日の朝刊では、次の2本が別の記事として載った。

- 「HashiCorpのCI侵害を受け、Terraform利用者が取るべき対応を解説」
- 「HashiCorpがCIシステムへの侵害を公表、セキュリティ更新を告知」

### 5. 画像と文章の作成（edition.ts、format.ts、digest-image.ts、render.ts）

- `editionFor` が起動時刻から刊を決める。日本時間で10時前は朝刊、15時前は昼刊、それ以降は夕刊。7:20 の起動なら朝刊で、`nextDeliveryLabel` は「12:00 昼刊」を返す
- `orderItems` が番号の順を決める。トップ（最も値の高い記事）、話題の順（`topics` の並び）、ひとこと枠の順。画像とリンク一覧の番号はどちらもこの順なので一致する
- `config.json` の `sourceNames` で、ソース名を短い呼び名に置き換える（`main.ts`）

画像:

- `buildDigestImage` が、satori に渡す要素の木（`{ type: "div", props: { style, children } }` の入れ子）を組み立てる。JSX は使わない
- 上から、題字（`config.json` の `title`、既定は `ovsl press`）と刊の印、トップ記事、2列の記事、ひとこと枠、奥付（次回の配信、「良い」が多いソース、件数）の順
- `splitColumns` は、記事ごとの高さの見積もり（`estimateHeight`）から、左右の列の長さがそろう位置で2列に分ける
- 見出しは BudouX で文節に区切り、文節の途中で改行しない。16字を超える文節（長い英単語や URL）だけは途中での改行を許す
- `renderPng` が satori で SVG に、resvg で PNG（横1080px）にする。フォントは `FONT_DIR` の Noto Sans JP（400、700、900）

文章:

| 関数 | 送る場面 |
| --- | --- |
| `formatLinks` | 画像と一緒に送る番号付きリンクの一覧。2000字を超えるときは下の記事から外す |
| `linkUrl` | 記事のリンク先。既定（`digest.links: original`）は元記事で、`stripTracking` で utm_* などの追跡用パラメータだけを外す。`miniflux` のときと、元記事の URL が http(s) として読めないときは Miniflux の記事ページ（`entryUrl`）。例: `https://example.com/a?utm_source=rss&page=2` → `https://example.com/a?page=2` |
| `formatDigest` | 画像を作れなかったとき。要約入りのテキストで、その旨を書く |
| `formatEmpty` | 載せる記事がなかったとき。確認した件数と次回の配信を1行で |
| `formatAltText` | 画像の代替テキスト（1024字まで） |

続報の記事には、リンク一覧・代替テキスト・画像のメタ行に「続報」と付ける。件数の行（`countsLabel`）には、既出の話題として外した数も出す。
| `DISLIKE_PROMPT` | ダイジェストの直後に送る「いまいち」用のメッセージ |

### 6. 送信と記録（discord.ts、db.ts）

- `recordDigest` が、送信と記録を1つのトランザクションで行う。`digests` に1行足し、`digest_items` に番号と記事を書き、今回検討した記事の `entries.digest_id` を埋める。その中で `postToDiscord` を呼び、送信に失敗したら記録も取り消す。配信していないのに配信済みの扱いになることはない
- `postToDiscord` は、画像があれば multipart で送る。Discord が 429 を返したら、指定された秒数を待って最大3回やり直す
- 記録のあと、`addReactions` で 1️⃣〜 を付ける。ここで失敗しても記録は取り消さない
- 選ばれなかった記事も配信済みの扱いにし、次回に持ち越さない

## データベース（feeder）

Miniflux のデータベースとは別に、同じ PostgreSQL の `feeder` データベースを使う。

| 表 | 1行の単位 | 主な列 |
| --- | --- | --- |
| `entries` | 記事 | `entry_id`（Miniflux の ID）、`feed_id`、`title`、`url`、`source`、`excerpt`、`blocked_by`（タイトルのルールならパターン、URL のルールなら `url:` を付けたパターン）、`relevance`、`quality`、`clickbait`、`topic`、`headline`、`summary`、`score_error`、`digest_id`、`starred_at`（Miniflux のスターを付けた時刻） |
| `digests` | 配信1回 | `id`、`edition`、`sent_at`、`item_count`、`channel_id`、`message_id`、`dislike_message_id` |
| `digest_items` | 配信に載った記事 | `digest_id`、`number`、`entry_id`、`feed_id`、`slot`（`main` か `wildcard`）、`liked`、`disliked` |

`entries.digest_id` が空の記事が「まだ配信していない記事」。

## テスト

純粋な処理のファイルごとに `test/*.test.ts` がある。関数の動きは、テストの入力と期待値を読むのが早い。

```sh
npm test                        # すべて
npx vitest run test/url.test.ts # 1ファイルだけ
```

外部とやりとりする部分は、`npm run dev -- --dry-run --image-out out.png` で、送信も記録もせずに確かめる。
