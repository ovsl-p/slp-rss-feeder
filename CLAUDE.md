# slp-rss-feeder

Miniflux に集めた記事を LLM で採点し、朝・昼・夕の3回、ダイジェストとして Discord に送るバッチジョブ。

## 構成

- Miniflux と PostgreSQL は Docker Compose で常駐させる（`docker-compose.yml`）
- このリポジトリの TypeScript は常駐しない。systemd timer で1日3回起動し、処理を終えたら終了する
- 採点結果と配信履歴は、同じ PostgreSQL の別データベース `feeder` に保存する。Miniflux のデータベースには書き込まない
- LLM は OpenAI 互換の Chat Completions API を API キーで呼ぶ。Claude のサブスクリプション認証は使わない

## 開発

- Node.js 22 以上、ESM、TypeScript strict
- `npm run typecheck` と `npm test` が通る状態でコミットする
- 外部 API（Miniflux、LLM、Discord）を呼ぶ処理と、純粋な処理（ルール、選定、整形）はファイルを分け、純粋な処理にテストを書く
- 秘密情報は `.env` に置き、コミットしない。新しい設定値は `.env.example` にも追加する
- コメントとドキュメントは日本語で書く
- ファイルの役割や処理の流れ、データベースの表、設定値を変えたときは、同じ変更で `docs/architecture.md`（と必要なら README）も更新する
