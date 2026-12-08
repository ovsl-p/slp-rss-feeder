-- バッチジョブの採点結果・配信履歴を保存するデータベース。
-- Miniflux のデータベースとは分けておき、Miniflux の移行処理と干渉しないようにする。
CREATE DATABASE feeder;
