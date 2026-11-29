# Apex 上部順位帯のデモ

Windowsで [START_DEMO.cmd](START_DEMO.cmd) を実行し、[配信コントロール](http://127.0.0.1:4173/)を開きます。Node.js 20以降で、追加パッケージのインストールは不要です。ターミナルからはこのフォルダで `node server.cjs` を実行できます。

OBSのブラウザソースには `http://127.0.0.1:4173/overlay` を指定し、幅1920、高さ1080に設定します。背景画像つきの画面は管理画面のプレビューで確認できます。OBS向け出力は透過です。操作画面とOBSは同じページを表示します。

- **表示設定**で総合／試合単体の得点、切替間隔、OBSへの表示、一時停止と手動送りを操作します。初期状態は6秒で切り替わり、20チームを約30秒で一巡します。
- **チーム・広告ボード**では、左下のチーム紹介と右下の広告をそれぞれ送出できます。広告は文字・画像を組み合わせられます。画像は2 MB以下のPNG・JPEG・WebPに対応し、表示ボタンを押すとOBSにも反映します。3つの表示は個別にオン・オフできます。
- **模擬試合**で自動イベントを流すか、任意の生存チームへのキル・脱落を入力します。更新停止を再現すると、最後の得点を保持して帯に「更新停止」を表示します。
- **リザルト送出**は試合終了後に使えます。デモの「模擬試合を終了」を押すと、残存チームに現在のキル数順で着順を付けて試せます。「試合結果」または「総合順位」を選んで「プレビュー」し、「配信に表示」を押すとOBS向けに全画面で送出します。「試合画面に戻す」で、順位速報とボードの表示へ戻ります。
- **出場名簿**の「チーム・選手を登録／編集」で、チームと選手名を登録できます。控えも含めて3〜12名を1行ずつ入力します。名簿は `demo/.data/roster.json` に保存され、再起動後も使えます。
- **次の試合を準備**を押すと、出場チームと各3選手を選択できます。前の試合の編成が初期値です。「選択をすべて解除」から組み直すこともできます。「この名簿で試合開始」で選択が確定し、キルと着順がリセットされます。チーム紹介ボードには選んだ選手名も表示します。
- 最後の1部隊まで進めたときは、模擬試合の得点を次戦の累積点に加えます。進行・累積得点・広告素材はメモリに保持され、再起動すると最初の模擬試合に戻ります。

## Overstatの試合結果を使う

1. **Overstat連携**に公開大会ページか共有リンクを貼り、「自動取得を開始」を押します。PCのChromeまたはEdgeで、公開ページの `Share / Export → Liquipedia` をバックグラウンドで読み取ります。認証や拡張機能の追加は不要です。
2. 初回取得後は約60秒ごとに同期します。最新試合のリザルトに自動追従し、過去試合も表示できます。試合が終わって公開された着順・キルと、その大会の順位点・キル換算で試合結果と総合順位を計算します。
3. データに訂正が必要な場合だけ「取り込んだ試合結果を訂正」を開き、着順・キル・調整点を保存します。元のデータと訂正内容をローカルの `.data/overstat.json` に保持し、再同期後も訂正を適用します。「配信に表示」を押した時点の結果をOBSへ送出します。

連携は公開済みの試合結果を取得します。試合中のキル速報を行うにはゲーム内のLiveAPIが別途必要です。連携停止で模擬試合の操作に戻れます。別のポートにする場合は `APEX_DEMO_PORT` を指定して起動し、URLのポート番号を揃えます。

## プレビュー素材

背景の [arena.png](arena.png) は組み込みの画像生成ツールで作成しました。生成時には次のプロンプトを指定しました。

> Use case: stylized-concept. Asset type: realistic widescreen background plate for the private preview window of a student esports broadcast control dashboard. Create an original fictional futuristic alpine industrial competition arena from an elevated spectator camera: foreground rough dark stone and a few hints of pines, snow-dusted dark rocky mountains, a large cluster of industrial research buildings with flat charcoal roofs and cream/yellow engineering details in the valley, suspended utility bridges, teal-gray sky and late afternoon light. A thin distant amber arc of illuminated arena boundary on the far right hillside. Strong readable layered depth and photorealistic game-engine look, desaturated cool slate and olive hues, unobtrusive dark foreground, center of interest slightly right of center. Ultra-wide landscape composition safe to center crop to 16:9. Original design. No recognizable existing video game locations or assets, no people, weapons, characters, text, logos, game HUD, watermarks, borders, graphics or overlay.
