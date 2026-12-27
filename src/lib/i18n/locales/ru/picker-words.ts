const pickerWords: Record<string, string> = {
  "{n} sources couldn't be reached": "Недоступно источников: {n}",
  "{name} could not be reached": "Не удалось связаться с {name}",
  "So Harbor cannot tell whether this title has sources. Try again in a moment.":
    "Поэтому Harbor не знает, есть ли источники для этого названия. Попробуйте снова через минуту.",
  "No source played": "Ни один источник не воспроизвёлся",
  "Harbor tried the sources it found for {title} and none of them played.":
    "Harbor попробовал найденные источники для {title}, но ни один не воспроизвёлся.",
  "No source starts by itself": "Ни один источник не запускается сам",
  "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.":
    "Harbor нашёл источники для {title}, но ни один не запускает без вопроса. Вы можете выбрать источник сами.",
  "No addon has a source for {title}.": "Ни в одном дополнении нет источника для {title}.",
  "No stream addon is installed.": "Не установлено ни одного дополнения с потоками.",
  "No addon in use can find sources for this title.":
    "Ни одно из используемых дополнений не может найти источники для этого названия.",
  "Often it is one of these:": "Часто причина одна из этих:",
  "A debrid key (TorBox, Real-Debrid and others) is missing or has expired.":
    "Ключ дебрида (TorBox, Real-Debrid и другие) отсутствует или истёк.",
  "The title is too new and no source has it yet.":
    "Это слишком новое название: его ещё нет ни в одном источнике.",
  "Older or foreign titles often need another stream addon to find anything.":
    "Для старых или зарубежных названий часто нужно ещё одно дополнение с потоками.",
  "Anime sources are usually richer through a stream addon with an anime config. Make sure one is installed.":
    "Источников аниме обычно больше через дополнение с потоками, у которого есть аниме-конфигурация. Убедитесь, что такое дополнение установлено.",
  "Sample addon 4K": "Пример дополнения 4K",
};

export default pickerWords;
