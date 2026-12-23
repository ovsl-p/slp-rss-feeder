# slp-rss-feeder

関心のある話題のニュースやブログを Miniflux で集め、LLM で採点して、毎日 7:30・12:00・18:00 にダイジェストとして Discord へ送ります。煽り見出しの記事は配信前に落とし、見出しは LLM が作った中立な要約に置き換えます。

## 構成

```
RSSフィード → Miniflux（常駐） → PostgreSQL
                                   ↑↓
        バッチジョブ（1日3回起動）：新着取得 → 採点 → 選定 → Discord へ送信
```

- **Miniflux + PostgreSQL**：Docker Compose で常駐。フィードの取得、記事の保存、閲覧画面、API を受け持つ
- **バッチジョブ**：このリポジトリの TypeScript。systemd timer で配信の10分前に起動し、終わったら終了する

## セットアップ

### 1. Miniflux と PostgreSQL を起動する

```sh
cp .env.example .env   # パスワードなどを書き換える
docker network create shared   # 初回だけ。別の compose のコンテナから Miniflux を使うためのネットワーク
docker compose up -d
```

Miniflux は `127.0.0.1:8080` でだけ待ち受けます。スマホから開くときは Tailscale を使います。

```sh
sudo tailscale serve --bg 8080
```

`.env` の `MINIFLUX_BASE_URL` は Tailscale で開くときの URL にしてください。`digest.links` を `miniflux` にしたときは、記事リンクもこの URL から作ります。

「良い」を付けた記事の一覧（お気に入りページ）は、配信のたびに `public/favorites/index.html` に書き出します。Tailscale Serve でこのフォルダを配信すると、スマホから開けます（`--https` は Miniflux と同じポートにそろえる。下の例は Miniflux を 8443 番で出している場合）。

```sh
sudo tailscale serve --bg --https=8443 --set-path=/favorites /home/feeder/slp-rss-feeder/public/favorites
```

開くのは `https://<マシン名>.<tailnet>.ts.net:8443/favorites/` です。見出し・要約・ソースでの検索、話題での絞り込み、月ごとの切り替えができます。絞り込みの条件は URL に残るので、そのままブックマークや共有ができます。

別の compose で動くコンテナ（Hermes Agent など）から Miniflux の API を使うときは、そのコンテナも `shared` ネットワークに入れ、`http://miniflux:8080` を呼びます。PostgreSQL は `shared` に入れていないので、そちらからは届きません。

### 2. バッチジョブを設定する

1. Miniflux にログインしてフィードを登録し、「設定 > API キー」でキーを発行して `.env` の `MINIFLUX_API_KEY` に入れる
2. `.env` に LLM の API キー（`LLM_API_KEY`）と Discord の送り先を入れる。送り先は次のどちらか一方
   - Webhook で送る: `DISCORD_WEBHOOK_URL`
   - 既存の Bot として送る: `DISCORD_BOT_TOKEN` と `DISCORD_CHANNEL_ID`（Bot に送り先チャンネルの「メッセージを送信」の権限が必要）
3. 設定ファイルを用意する

   ```sh
   cp config.example.json config.json   # 関心・話題・しきい値を書き換える
   ```

4. ビルドして、送信せずに試す

   ```sh
   npm ci
   npm run fonts   # ダイジェスト画像のフォント（Noto Sans JP の3つの太さ、約16MB）を ./fonts に取得
   npm run build
   set -a; . ./.env; set +a
   node dist/main.js --dry-run --image-out digest.png
   ```

   `--dry-run` は新着の取得と採点まで行い、Discord には送らずにメッセージを表示します。`--image-out` を付けると、ダイジェスト画像をそのパスに保存します。配信済みの記録も付けないので、何度でも試せます。

### 3. systemd timer で1日3回動かす

`deploy/systemd/` のユニットの `User` とパスを環境に合わせて書き換えてから登録します。

```sh
sudo cp deploy/systemd/slp-rss-feeder.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now slp-rss-feeder.timer
systemctl list-timers slp-rss-feeder.timer   # 次回の起動時刻を確認
sudo systemctl start slp-rss-feeder.service  # 今すぐ1回動かす
journalctl -u slp-rss-feeder.service -e      # ログを見る
```

## 設定ファイル（config.json）

| キー | 内容 |
| --- | --- |
| `title` | ダイジェストの題字（既定 `ovsl press`） |
| `interests` | 採点の基準にする、自分の関心の説明 |
| `topics` | ダイジェストの話題の分け方。この順に並ぶ |
| `digest.maxItems` | 1回に載せる最大件数（既定 8） |
| `digest.minRelevance` | 載せる記事の関心度の下限（0〜10、既定 5） |
| `digest.maxClickbait` | これを超える煽り度の記事は除外（0〜10、既定 4） |
| `digest.lookbackHours` | これより古い記事は載せない（既定 24時間） |
| `digest.duplicateThreshold` | 見出しの類似度がこれ以上なら同じ話題としてまとめる（0〜1、既定 0.5） |
| `digest.links` | 番号付きリンクの行き先。`original` は元記事（追跡用のパラメータ utm_* などは外す）、`miniflux` は Miniflux の記事ページ（既定 `original`） |
| `digest.minPerTopic` | 話題ごとに最低限載せる本数。しきい値以上の記事がある話題からは、関心度が低めでも先に選ぶ（「other」は対象外、省略すると0） |
| `digest.maxPerTopic` | 1つの話題から載せる本数の上限。空いた枠はほかの話題で埋め、足りなければ上限を超えて埋める（省略すると上限なし） |
| `feedback.enabled` | 「良い／いまいち」のリアクションを受け付けるか（Bot で送るときだけ有効、既定 true） |
| `feedback.collectDays` | この日数以内の配信のリアクションを、起動のたびに読み直す（既定 7日） |
| `feedback.windowDays` | この日数以内のフィードバックから、フィードの重みを計算する（既定 30日） |
| `feedback.weightPerVote` | 「良い」1つで関心度に足す重み。「いまいち」は同じだけ引く（既定 0.5） |
| `feedback.maxWeight` | フィードの重みの絶対値の上限（既定 2） |
| `favorites.enabled` | 「良い」が付いた記事の一覧ページを書き出すか（Bot で送るときだけ、既定 true） |
| `favorites.outputPath` | 一覧ページの書き出し先（既定 `public/favorites/index.html`）。dry-run では書かず、`--favorites-out <パス>` を付けたときだけそこに書く |
| `feedback.starLiked` | 「良い」が付いた記事に Miniflux のスターを付けるか（既定 true）。付けたあとで「良い」を外しても、スターは外さない |
| `wildcard.enabled` | ひとこと枠を入れるか（既定 true） |
| `wildcard.minQuality` | ひとこと枠の候補にする記事の質の下限（0〜10、既定 7） |
| `sourceNames` | ソース名の短い呼び名。キーは Miniflux のフィード名、値は画像とリンク一覧に出す名前（省略時はフィード名のまま） |
| `repeat.enabled` | 直近に配信した出来事と同じ記事を外し、続報は「続報」として載せるか（既定 true） |
| `repeat.recentDays` | この日数以内に配信した記事と比べる（既定 3日） |
| `repeat.llm` | LLM で同じ出来事か・続報かを判定するか。false なら URL と見出しの類似度だけで外す（既定 true） |
| `rules.blockTitlePatterns` | タイトルがこの正規表現に当たる記事は採点せずに除外（省略時は `src/rules.ts` の既定値） |
| `rules.blockUrlPatterns` | 元記事の URL がこの正規表現に当たる記事は採点せずに除外。既定は SNS の投稿（X・Bluesky・Threads・Mastodon・Misskey）。省略時は `src/rules.ts` の既定値 |

## 処理の流れ

ファイルごとの役割と、具体例を交えた詳しい説明は [docs/architecture.md](docs/architecture.md) を参照。

1. Miniflux の API から前回以降の新着を取り、`feeder` データベースに保存する。タイトルがルールに当たった記事と、元記事が SNS の投稿（URL で判断）の記事は除外の印を付ける
2. まだ採点していない記事を LLM で採点する（関心度・記事の質・煽り度・話題・中立な見出し・要約）
3. 直近の配信に付いた「良い／いまいち」のリアクションを読み、フィードごとの重みを計算する（Bot で送るときだけ）。「良い」が付いた記事には Miniflux のスターを付け、お気に入りページ（`public/favorites/index.html`）を書き直す
4. 煽り度の高い記事を除き、関心度にフィードの重みを足した値の高い順に選ぶ。関心度がしきい値に届かない記事からも、質の高い1本を「ひとこと枠」として最後に加える。URL が同じ記事（追跡用パラメータなどを除いて比べる）と、見出しの似た記事は1件にまとめる。直近3日に配信した出来事と同じ記事は LLM で見分けて外し、新しい事実が中心の続報は「続報」として残す
5. 新聞風の画像（横1080px）と番号付きリンクを Discord に送り、今回検討した記事に配信済みの印を付ける。選ばれなかった記事も次回には持ち越さない。採点に失敗した記事だけ次回に再採点する。画像を作れないとき（フォントがないなど）は、要約入りのテキストだけを送る。載せる記事が1本もないときは、確認した件数と次回の配信時刻を1行だけ送る

## フィードバック（良い／いまいち）

Bot で送ると、ダイジェストのメッセージと、直後の「いまいち」用のメッセージに 1️⃣〜🔟 のリアクションが付きます。良かった記事はダイジェストの番号を、いまいちだった記事は「いまいち」用のメッセージの番号を押してください。次の配信の起動時に読み取り、フィードごとの重みに反映します。リアクションを外せば取り消せます。

## 開発

```sh
npm run typecheck
npm test
npm run dev -- --dry-run   # tsx でビルドせずに動かす
```
