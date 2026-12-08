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
docker compose up -d
```

Miniflux は `127.0.0.1:8080` でだけ待ち受けます。スマホから開くときは Tailscale を使います。

```sh
sudo tailscale serve --bg 8080
```

`.env` の `MINIFLUX_BASE_URL` は Tailscale で開くときの URL にしてください。配信する記事リンクもこの URL から作ります。
