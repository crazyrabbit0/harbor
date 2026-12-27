const pickerWords: Record<string, string> = {
  "{n} sources couldn't be reached": "{n}件のソースに接続できませんでした",
  "{name} could not be reached": "{name}に接続できませんでした",
  "So Harbor cannot tell whether this title has sources. Try again in a moment.":
    "そのため、この作品のソースがあるかどうかを確認できません。しばらくしてからもう一度お試しください。",
  "No source played": "再生できるソースがありませんでした",
  "Harbor tried the sources it found for {title} and none of them played.":
    "Harborは{title}で見つかったソースを試しましたが、どれも再生できませんでした。",
  "No source starts by itself": "自動で始まるソースがありません",
  "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.":
    "Harborは{title}のソースを見つけましたが、確認なしで再生するものはありません。ご自身で選べます。",
  "No addon has a source for {title}.": "{title}のソースがあるアドオンはありません。",
  "No stream addon is installed.": "ストリームアドオンがインストールされていません。",
  "No addon in use can find sources for this title.":
    "使用中のアドオンには、このタイトルのソースを探せるものがありません。",
  "Often it is one of these:": "よくある原因：",
  "A debrid key (TorBox, Real-Debrid and others) is missing or has expired.":
    "デブリッドのキー（TorBox、Real-Debridなど）がないか、期限が切れています。",
  "The title is too new and no source has it yet.":
    "作品が新しすぎて、まだどのソースにもありません。",
  "Older or foreign titles often need another stream addon to find anything.":
    "古い作品や海外作品を見つけるには、別のストリームアドオンが必要になることがよくあります。",
  "Anime sources are usually richer through a stream addon with an anime config. Make sure one is installed.":
    "アニメのソースは通常、アニメ設定のあるストリームアドオンを使うと充実します。そのようなアドオンがインストールされていることを確認してください。",
  "Sample addon 4K": "サンプルアドオン 4K",
};

export default pickerWords;
