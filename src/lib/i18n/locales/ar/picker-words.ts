const pickerWords: Record<string, string> = {
  "{n} sources couldn't be reached": "عدد المصادر التي تعذّر الوصول إليها: {n}",
  "{name} could not be reached": "تعذّر الوصول إلى {name}",
  "So Harbor cannot tell whether this title has sources. Try again in a moment.":
    "لذلك لا يستطيع Harbor معرفة ما إذا كانت لهذا العنوان مصادر. حاول مجددًا بعد قليل.",
  "No source played": "لم يعمل أي مصدر",
  "Harbor tried the sources it found for {title} and none of them played.":
    "جرّب Harbor المصادر التي وجدها لـ {title} ولم يعمل أيٌّ منها.",
  "No source starts by itself": "لا يوجد مصدر يبدأ تلقائيًا",
  "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.":
    "وجد Harbor مصادر لـ {title}، لكن ليس بينها ما يشغّله دون سؤال. يمكنك اختيار مصدر بنفسك.",
  "No addon has a source for {title}.": "لا توجد إضافة لديها مصدر لـ {title}.",
  "No stream addon is installed.": "لا توجد إضافة بث مثبّتة.",
  "No addon in use can find sources for this title.":
    "لا توجد إضافة مستخدمة يمكنها العثور على مصادر لهذا العنوان.",
  "Often it is one of these:": "غالبًا ما يكون السبب أحد هذه الأمور:",
  "A debrid key (TorBox, Real-Debrid and others) is missing or has expired.":
    "مفتاح debrid (TorBox وReal-Debrid وغيرهما) غير موجود أو انتهت صلاحيته.",
  "The title is too new and no source has it yet.": "هذا العنوان جديد جدًا ولا يتوفر في أي مصدر بعد.",
  "Older or foreign titles often need another stream addon to find anything.":
    "غالبًا ما تحتاج الأعمال القديمة أو الأجنبية إلى إضافة بث أخرى للعثور على أي شيء.",
  "Anime sources are usually richer through a stream addon with an anime config. Make sure one is installed.":
    "غالبًا ما تكون مصادر الأنمي أغنى من خلال إضافة بث ذات إعدادات للأنمي. تأكد من تثبيت واحدة.",
  "Sample addon 4K": "إضافة تجريبية 4K",
};

export default pickerWords;
