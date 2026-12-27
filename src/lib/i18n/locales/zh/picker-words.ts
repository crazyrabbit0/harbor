const pickerWords: Record<string, string> = {
  "{n} sources couldn't be reached": "无法连接到 {n} 个来源",
  "{name} could not be reached": "无法连接到 {name}",
  "So Harbor cannot tell whether this title has sources. Try again in a moment.":
    "因此 Harbor 无法确定此条目是否有来源。请稍后重试。",
  "No source played": "没有来源可以播放",
  "Harbor tried the sources it found for {title} and none of them played.":
    "Harbor 已尝试为 {title} 找到的来源，但都无法播放。",
  "No source starts by itself": "没有会自动开始的来源",
  "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.":
    "Harbor 找到了 {title} 的来源，但没有一个会在不询问的情况下开始播放。你可以自己选择一个。",
  "No addon has a source for {title}.": "没有插件提供 {title} 的来源。",
  "No stream addon is installed.": "未安装视频流插件。",
  "No addon in use can find sources for this title.": "正在使用的插件都无法查找此内容的来源。",
  "Often it is one of these:": "常见原因有：",
  "A debrid key (TorBox, Real-Debrid and others) is missing or has expired.":
    "Debrid 密钥（TorBox、Real-Debrid 等）缺失或已过期。",
  "The title is too new and no source has it yet.": "此条目太新，还没有任何来源。",
  "Older or foreign titles often need another stream addon to find anything.":
    "较老或外语条目通常需要其他视频流插件才能找到资源。",
  "Anime sources are usually richer through a stream addon with an anime config. Make sure one is installed.":
    "通过带有动漫配置的视频流插件，通常可以找到更多动漫资源。请确保已安装此类插件。",
  "Sample addon 4K": "示例插件 4K",
};

export default pickerWords;
