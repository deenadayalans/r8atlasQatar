(() => {
  const LS_KEY = 'touch_ui_lang';
  const LS_MAP_AR_ONLY_KEY = 'touch_map_ar_only';
  const CHANGE_EVENT = 'touch-language-changed';

  const STRINGS = {
    en: {
      scenePanel: 'SCENE PANEL',
      sceneMaker: 'SCENE MAKER',
      mediaManager: 'MEDIA MANAGER',
      scenePanelToolbar: 'Scene panel — basemap, Scene Maker, presets',
      basemap: 'BASEMAP',
      basemapAppTab: 'APP BASEMAP',
      storyManagerTab: 'STORY MANAGER',
      defaultBasemapAppTitle: 'APPLICATION BASEMAP',
      defaultBasemapAppHint:
        'Application-wide defaults—not tied to one story. New scenes inherit this. Mapbox custom styles and other external providers can be connected here when configured; templates also apply from Settings.',
      regions: 'REGIONS',
      markers: 'MARKERS',
      stories: 'SCENES',
      login: 'Login',
      logout: 'Logout',
      signedIn: 'Signed in',
      signedInAs: 'Signed in: {name}',
      markerBoxStyle: 'Marker Box Style',
      markerFill: 'Fill',
      markerBorder: 'Border',
      markerLabel: 'Marker',
      markerBorderWidth: 'Border width',
      markerBorderOnly: 'Marker pill',
      noPresetOnMap: 'No preset on the map',
      noPresetHelp: 'Load one from the toolbar (P1–P…), the Presets tab, or the dropdown above. Use Save as… to create a new preset.',
      home: 'Home',
      editing: 'Editing',
      unsavedChanges: '· Unsaved changes',
      saveBehavior: 'Save updates this preset. Save as… creates a new preset and leaves the original unchanged.',
      onAir: 'ON AIR',
      offline: 'OFFLINE',
      toolbarHome: 'HOME',
      toolbarMarkers: 'MARKERS',
      toolbarDraw: 'DRAW',
      selected: 'Selected',
      onMapPrefix: 'On map: ',
      presetPrefix: 'Preset: ',
      assignToSlot: 'Assign to slot',
      clearSlot: 'Clear slot',
      save: 'Save',
      saveAs: 'Save as…',
      saveAsPreset: 'Save as preset…',
      cancel: 'Cancel',
      dontSave: "Don't save",
      savePresetQuestion: 'Save preset?',
      signInToSavePresets: 'Sign in to save presets',
      unsavedChangesPrompt: 'You have unsaved changes (fills, markers, view, etc.). Save before closing the Scene panel?',
      previewChangesAccount: 'You can preview your changes, but preset creation/saving is per account.',
      noActivePresetOnMap: 'No active preset on the map. Use Save as… or cancel.',
      noActivePresetLoadOrSaveAs: 'No active preset on the map. Load a preset first, or use Save as… to create a new one.',
      couldNotLoadScenes: 'Could not load scenes. Is the server running?',
      deleteAllPresetsConfirm: 'Delete all presets? All saved preset files will be removed and slot buttons reset to P1, P2, P3, P4.',
      saveFailedHint: 'Open a story scene in Scene Maker and save there.',
      saveFailedWithDetail: 'Save failed: {detail} — {hint}',
      saveFailedSimple: 'Save failed. {hint}',
      sceneSaveFailedWithDetail: 'Scene save failed: {detail}',
      sceneSaveFailedSimple: 'Scene save failed.',
      saveSuccessNew: '✓ Save successful — new preset «{name}»',
      saveSuccessUpdated: '✓ Save successful — updated «{name}»',
      sceneSaveSuccessNew: '✓ Scene saved — new scene «{name}»',
      sceneSaveSuccessUpdated: '✓ Scene saved — updated «{name}»',
      saveSceneQuestion: 'Save scene?',
      unsavedSceneChangesPrompt: 'You have unsaved scene changes (fills, markers, view, etc.). Save before closing the Scene panel?',
      saveAsScene: 'Save as scene…',
      mediaMgrToolbarToggle: 'Toolbar',
      mediaMgrFromServer: 'Server',
      mediaMgrFromDevice: 'This device',
      mediaMgrFromSession: 'This session',
      mediaMgrEmptyList: 'No media yet. Use Browse below or add server files to media/.',
      mediaMgrRemoveTitle: 'Remove from list',
      mediaMgrLimitTen: 'At most 10 items can show on the toolbar. Turn another item off (eye) first, then turn this one on.',
      mediaMgrNeedIndexedDb: 'Browser storage (IndexedDB) is required to add files here. Enable it or try another browser.',
      mediaMgrShowOnToolbar: 'Show on toolbar',
      mediaMgrHideFromToolbar: 'Hide from toolbar',
      mediaMgrDragReorder: 'Drag to reorder',
      mediaMgrRemoveDevice: 'Remove from this device',
      mediaMgrDoubleClickRename: 'Double-click to rename',
      mediaMgrRenameInput: 'Toolbar label — Enter to save, Escape to cancel',
      mediaMgrOriginalFile: 'Original file',
      mediaMgrImportFolder: 'Import folder…',
      mediaMgrDirBtnTitle: 'Import images and videos from a folder (top-level files only). Works in Chrome or Edge on HTTPS or localhost. Copies into browser storage like Browse.',
      mediaMgrDirPickerUnsupported: 'Folder import needs a supported browser (for example Chrome or Edge) and a secure page (HTTPS or localhost).',
      mediaMgrDirPickerEmpty: 'No files found in the top level of that folder.',
      mediaMgrDirPickerNoMatch: 'No supported image or video files were imported from that folder.',
      basemapTemplatePick: 'Select template…',
      basemapTemplatesTitle: 'Basemap templates',
      basemapTemplatesHint: 'Database: you always see your templates; others only see those you mark shared. Save updates your selected template; Save as copy creates your own. No database: this device only.',
      basemapTemplateSaveFallbackLocal: 'Could not save the template to the server (API missing or unavailable). It was saved on this device only. Redeploy the app server with the latest code, or fix the reverse proxy so /api/user/basemap-templates reaches Node.js.',
      basemapTemplateDeleteFallbackLocal: 'The server could not delete the template (API missing or unavailable). It was removed from this device only if it was stored here.',
      basemapTemplateApply: 'Apply',
      basemapTemplateSave: 'Save…',
      basemapTemplateDuplicate: 'Save as copy…',
      basemapTemplateDelete: 'Delete',
      basemapTemplateModalTitle: 'Save basemap template',
      basemapTemplateUpdateModalTitle: 'Update basemap template',
      basemapTemplateDuplicateModalTitle: 'Save a copy to my templates',
      basemapTemplateSharedLbl: 'Share with everyone signed in',
      basemapTemplateSharedHint: 'When off, only you see this template. When on, anyone signed in can apply it; only you can update or delete it.',
      basemapTemplateModalUpdate: 'Update template',
      basemapTemplateCopyOfPrefix: 'Copy of ',
      basemapTemplateNameLbl: 'Name',
      basemapTemplateIncludeLbl: 'Include when applying',
      basemapTplIncType: 'Basemap style (catalog URL + provider)',
      basemapTplIncAppearance: 'Greyscale & map brightness',
      basemapTplIncExtended: 'Labels, borders, regions, ruler color, geo offsets',
      basemapTplIncMarkerGraphics: 'Label pill opacity & targets',
      basemapTplIncMarkerBuild: 'Full marker build defaults (Scene Maker)',
      basemapTplIncTextLabels: 'Text label build defaults (Scene Maker)',
      basemapTplIncLock: 'Lock story basemap',
      basemapTplIncMaxScenes: 'Max scenes per story',
      basemapTplIncPresetMotion: 'Preset motion (fly, fades, wide view between scenes)',
      sceneShowLiveToolbarMarkers: 'Show toolbar markers for this story (all scenes)',
      mapboxGlobeProjectionLbl: 'Globe projection',
      mapboxTerrain3dLbl: '3D terrain',
      basemapTemplateModalCancel: 'Cancel',
      basemapTemplateModalConfirm: 'Save template'
    },
    ar: {
      scenePanel: 'لوحة المشهد',
      sceneMaker: 'صانع المشاهد',
      mediaManager: 'إدارة الوسائط',
      scenePanelToolbar: 'لوحة المشهد — الخريطة الأساسية، صانع المشاهد، الإعدادات',
      basemap: 'الخريطة الأساسية',
      basemapAppTab: 'خريطة التطبيق',
      storyManagerTab: 'مدير القصص',
      defaultBasemapAppTitle: 'خريطة التطبيق الأساسية',
      defaultBasemapAppHint:
        'إعدادات على مستوى التطبيق وليست لمشهد واحد. المشاهد الجديدة ترثها. يمكن ربط أنماط Mapbox وموفّري خرائط خارجيين آخرين هنا عند التكوين؛ وتُطبَّق القوالب أيضًا من الإعدادات.',
      regions: 'المناطق',
      markers: 'العلامات',
      stories: 'المشاهد',
      login: 'تسجيل الدخول',
      logout: 'تسجيل الخروج',
      signedIn: 'تم تسجيل الدخول',
      signedInAs: 'تم تسجيل الدخول: {name}',
      markerBoxStyle: 'تنسيق مربع العلامة',
      markerFill: 'التعبئة',
      markerBorder: 'الحد',
      markerLabel: 'العلامة',
      markerBorderWidth: 'سماكة الحد',
      markerBorderOnly: 'خلفية العلامة',
      noPresetOnMap: 'لا يوجد إعداد محفوظ على الخريطة',
      noPresetHelp: 'حمّل إعدادًا من شريط الأدوات أو تبويب القصص أو القائمة أعلاه. استخدم "حفظ باسم" لإنشاء إعداد جديد.',
      home: 'الرئيسية',
      editing: 'قيد التحرير',
      unsavedChanges: '· تغييرات غير محفوظة',
      saveBehavior: 'زر الحفظ يحدّث الإعداد الحالي. "حفظ باسم" ينشئ إعدادًا جديدًا.',
      onAir: 'على الهواء',
      offline: 'غير مباشر',
      toolbarHome: 'الرئيسية',
      toolbarMarkers: 'علامات',
      toolbarDraw: 'رسم',
      selected: 'محدد',
      onMapPrefix: 'على الخريطة: ',
      presetPrefix: 'الإعداد: ',
      assignToSlot: 'تعيين إلى خانة',
      clearSlot: 'مسح الخانة',
      save: 'حفظ',
      saveAs: 'حفظ باسم...',
      saveAsPreset: 'حفظ كإعداد...',
      cancel: 'إلغاء',
      dontSave: 'عدم الحفظ',
      savePresetQuestion: 'حفظ الإعداد؟',
      signInToSavePresets: 'سجل الدخول لحفظ الإعدادات',
      unsavedChangesPrompt: 'لديك تغييرات غير محفوظة (تعبئات، علامات، عرض...). هل تريد الحفظ قبل إغلاق لوحة المشهد؟',
      previewChangesAccount: 'يمكنك معاينة التغييرات، لكن إنشاء/حفظ الإعدادات مرتبط بالحساب.',
      noActivePresetOnMap: 'لا يوجد إعداد نشط على الخريطة. استخدم "حفظ باسم..." أو إلغاء.',
      noActivePresetLoadOrSaveAs: 'لا يوجد إعداد نشط على الخريطة. حمّل إعدادا أولا أو استخدم "حفظ باسم..." لإنشاء إعداد جديد.',
      couldNotLoadScenes: 'تعذر تحميل المشاهد. هل الخادم يعمل؟',
      deleteAllPresetsConfirm: 'حذف جميع الإعدادات؟ سيتم حذف كل الملفات المحفوظة وإعادة أزرار الاختصارات إلى P1 وP2 وP3 وP4.',
      saveFailedHint: 'افتح مشهدًا من مدير القصص ثم احفظه من صانع المشاهد.',
      saveFailedWithDetail: 'فشل الحفظ: {detail} — {hint}',
      saveFailedSimple: 'فشل الحفظ. {hint}',
      sceneSaveFailedWithDetail: 'فشل حفظ المشهد: {detail}',
      sceneSaveFailedSimple: 'فشل حفظ المشهد.',
      saveSuccessNew: '✓ تم الحفظ بنجاح — إعداد جديد «{name}»',
      saveSuccessUpdated: '✓ تم الحفظ بنجاح — تم تحديث «{name}»',
      sceneSaveSuccessNew: '✓ تم حفظ المشهد — مشهد جديد «{name}»',
      sceneSaveSuccessUpdated: '✓ تم حفظ المشهد — تم تحديث «{name}»',
      saveSceneQuestion: 'حفظ المشهد؟',
      unsavedSceneChangesPrompt: 'لديك تغييرات غير محفوظة في المشهد (التعبئات، العلامات، العرض...). هل تريد الحفظ قبل إغلاق لوحة المشهد؟',
      saveAsScene: 'حفظ كمشهد...',
      mediaMgrToolbarToggle: 'الشريط',
      mediaMgrFromServer: 'الخادم',
      mediaMgrFromDevice: 'هذا الجهاز',
      mediaMgrFromSession: 'هذه الجلسة',
      mediaMgrEmptyList: 'لا توجد وسائط بعد. استخدم التصفح أدناه أو أضف ملفات على الخادم في media/.',
      mediaMgrRemoveTitle: 'إزالة من القائمة',
      mediaMgrLimitTen: 'لا يمكن إظهار أكثر من 10 عناصر في الشريط. أخفِ عنصرًا آخر (العين) أولًا ثم فعّل هذا.',
      mediaMgrNeedIndexedDb: 'يلزم تخزين المتصفح (IndexedDB) لإضافة الملفات هنا. فعّله أو جرّب متصفحًا آخر.',
      mediaMgrShowOnToolbar: 'إظهار في الشريط',
      mediaMgrHideFromToolbar: 'إخفاء من الشريط',
      mediaMgrDragReorder: 'اسحب لإعادة الترتيب',
      mediaMgrRemoveDevice: 'إزالة من هذا الجهاز',
      mediaMgrDoubleClickRename: 'انقر نقرًا مزدوجًا لإعادة التسمية',
      mediaMgrRenameInput: 'تسمية الشريط — Enter للحفظ، Escape للإلغاء',
      mediaMgrOriginalFile: 'الملف الأصلي',
      mediaMgrImportFolder: 'استيراد مجلد…',
      mediaMgrDirBtnTitle: 'استيراد صور وفيديو من مجلد (الملفات في المستوى الأعلى فقط). يعمل في Chrome أو Edge عبر HTTPS أو localhost. يُنسخ إلى تخزين المتصفح مثل التصفح.',
      mediaMgrDirPickerUnsupported: 'استيراد المجلد يحتاج متصفحًا مدعومًا (مثل Chrome أو Edge) وصفحة آمنة (HTTPS أو localhost).',
      mediaMgrDirPickerEmpty: 'لا توجد ملفات في المستوى الأعلى من ذلك المجلد.',
      mediaMgrDirPickerNoMatch: 'لم يُستورد أي صورة أو فيديو مدعوم من ذلك المجلد.',
      basemapTemplatePick: 'اختر قالبًا…',
      basemapTemplatesTitle: 'قوالب الخريطة الأساسية',
      basemapTemplatesHint: 'قاعدة البيانات: ترى دائمًا قوالبك؛ الآخرون يرون فقط ما علّمتَه مشاركًا. «حفظ» يحدّث القالب المحدد؛ «حفظ كنسخة» ينشئ قالبًا لك. بدون قاعدة بيانات: هذا الجهاز فقط.',
      basemapTemplateSaveFallbackLocal: 'تعذّر حفظ القالب على الخادم (واجهة API غير متوفرة أو غير متاحة). تم الحفظ على هذا الجهاز فقط. أعد نشر خادم التطبيق بأحدث نسخة أو أصلح البروكسي العكسي ليصل المسار /api/user/basemap-templates إلى Node.js.',
      basemapTemplateDeleteFallbackLocal: 'تعذّر حذف القالب على الخادم (واجهة API غير متوفرة أو غير متاحة). تمت الإزالة من هذا الجهاز فقط إن كان مخزّناً هنا.',
      basemapTemplateApply: 'تطبيق',
      basemapTemplateSave: 'حفظ…',
      basemapTemplateDuplicate: 'حفظ كنسخة…',
      basemapTemplateDelete: 'حذف',
      basemapTemplateModalTitle: 'حفظ قالب الخريطة الأساسية',
      basemapTemplateUpdateModalTitle: 'تحديث قالب الخريطة الأساسية',
      basemapTemplateDuplicateModalTitle: 'حفظ نسخة إلى قوالبي',
      basemapTemplateSharedLbl: 'مشاركة مع جميع المسجلين',
      basemapTemplateSharedHint: 'عند الإيقاف يرى القالب أنت فقط. عند التفعيل يمكن لأي مسجّل تطبيقه؛ أنت فقط من يحدّثه أو يحذفه.',
      basemapTemplateModalUpdate: 'تحديث القالب',
      basemapTemplateCopyOfPrefix: 'نسخة من ',
      basemapTemplateNameLbl: 'الاسم',
      basemapTemplateIncludeLbl: 'تضمين عند التطبيق',
      basemapTplIncType: 'نمط الخريطة الأساسية (رابط الكتالوج + المزود)',
      basemapTplIncAppearance: 'التدرج الرمادي وسطوع الخريطة',
      basemapTplIncExtended: 'التسميات والحدود والمناطق ولون المسطرة والإزاحات الجغرافية',
      basemapTplIncMarkerGraphics: 'شفافية قرص التسمية والأهداف',
      basemapTplIncMarkerBuild: 'إعدادات افتراضية كاملة لبناء العلامات (صانع المشهد)',
      basemapTplIncTextLabels: 'إعدادات افتراضية لتسميات النص (صانع المشهد)',
      basemapTplIncLock: 'قفل الخريطة الأساسية للقصة',
      basemapTplIncMaxScenes: 'الحد الأقصى للمشاهد لكل قصة',
      basemapTplIncPresetMotion: 'حركة الإعداد (طيران، تلاشٍ، عرض واسع بين المشاهد)',
      sceneShowLiveToolbarMarkers: 'إظهار علامات الشريط لهذه القصة (كل المشاهد)',
      mapboxGlobeProjectionLbl: 'إسقاط الكرة الأرضية',
      mapboxTerrain3dLbl: 'تضاريس ثلاثية الأبعاد',
      basemapTemplateModalCancel: 'إلغاء',
      basemapTemplateModalConfirm: 'حفظ القالب'
    }
  };
  const PHRASES_AR = {
    'Map Label Colours': 'ألوان تسميات الخريطة',
    Show: 'إظهار',
    'Label type': 'نوع التسمية',
    'Show pill': 'إظهار الخلفية',
    'Pill padding': 'حشو الخلفية',
    'Pill color': 'لون الخلفية',
    'Text color': 'لون النص',
    Size: 'الحجم',
    Custom: 'مخصص',
    Country: 'الدولة',
    Capitals: 'العواصم',
    Cities: 'المدن',
    Seas: 'البحار',
    Borders: 'الحدود',
    Coast: 'السواحل',
    Locator: 'المحدد',
    Sec: 'ث',
    'No pan/zoom': 'بدون تحريك/تكبير',
    'Reset to defaults': 'إعادة الافتراضي',
    Regions: 'المناطق',
    'Countries ': 'الدول ',
    'Cities ': 'المدن ',
    'Place Search': 'بحث الأماكن',
    SELECTED: 'المحدد',
    LOCATIONS: 'المواقع',
    STORIES: 'القصص',
    'TYPE FILTER': 'تصفية النوع',
    'Reload Data': 'إعادة تحميل البيانات',
    'PRESET MANAGER': 'مدير الإعدادات',
    'Editing: —': 'قيد التحرير: —',
    'New scene': 'مشهد جديد',
    'Log out': 'تسجيل الخروج',
    'QUICK SLOTS': 'الاختصارات السريعة',
    '+ Add preset button': '+ إضافة زر إعداد',
    '- Delete preset button': '- حذف زر إعداد',
    'Clear quick slots': 'مسح الاختصارات السريعة',
    'SCENE LIBRARY': 'مكتبة المشاهد',
    OFFLINE: 'غير مباشر',
    'ON AIR': 'على الهواء',
    SATELLITE: 'أقمار صناعية',
    CUSTOM: 'مخصص',
    Greyscale: 'تدرج رمادي',
    'Greyscale strength': 'شدة التدرج الرمادي',
    'Map brightness': 'سطوع الخريطة',
    'MAP LABEL STYLES': 'أنماط تسميات الخريطة',
    'Marker Box Style': 'تنسيق مربع العلامة',
    Fill: 'التعبئة',
    Border: 'الحد',
    Marker: 'العلامة',
    'Border width': 'سماكة الحد',
    'Border only (no fill)': 'حد فقط (بدون تعبئة)',
    'Marker pill': 'خلفية العلامة'
    ,
    'All settings here are global and apply to every preset. Changes are saved automatically; no need to save.': 'كل الإعدادات هنا عامة وتطبق على كل إعداد محفوظ. يتم حفظ التغييرات تلقائيا؛ لا حاجة للحفظ.',
    'Used for the system and for new scenes. Set once.': 'تستخدم للنظام وللمشاهد الجديدة. يتم ضبطها مرة واحدة.',
    'Note: Greyscale applies to SATELLITE only. CUSTOM style is always full colour.': 'ملاحظة: التدرج الرمادي يطبق على الأقمار الصناعية فقط. النمط المخصص يبقى بالألوان الكاملة.',
    'Affects the map camera only (CUSTOM and SATELLITE), not country or city fills.': 'يؤثر على عرض الخريطة فقط (مخصص/أقمار صناعية)، وليس على تعبئة الدول أو المدن.',
    'Defaults apply to markers and text labels.': 'الإعدادات الافتراضية تطبق على العلامات وتسميات النص.',
    'For marker symbols, drag the label pill to map position (not by labels tab).': 'لرموز العلامات، اسحب شريط التسمية إلى موضعه على الخريطة (وليس من تبويب التسميات).',
    'Drag a marker onto the map. For marker symbols, drag the label pill to position it. Click a marker to edit in the Edit marker box.': 'اسحب علامة إلى الخريطة. لرموز العلامات اسحب شريط التسمية لتحديد موقعه. اضغط على العلامة للتعديل في صندوق "تعديل العلامة".',
    'Search for a country, then adjust colour, opacity, and options in the table below.': 'ابحث عن دولة ثم عدّل اللون والشفافية والخيارات في الجدول أدناه.',
    'Shown on all maps and presets. Style in the table above; text to add below, then drag label on the map to position it.': 'تظهر على جميع الخرائط والإعدادات المحفوظة. اضبط النمط في الجدول أعلاه، ثم أضف النص أدناه واسحب التسمية على الخريطة لتحديد موضعها.',
    'No preset on the map': 'لا يوجد إعداد محفوظ على الخريطة',
    'Load one from the toolbar (P1–P…), the Presets tab, or the dropdown above. Use Save as… to create a new preset.': 'حمّل إعدادًا من شريط الأدوات (P1…)، أو من تبويب القصص، أو من القائمة أعلاه. استخدم "حفظ باسم" لإنشاء إعداد جديد.',
    'Save updates this preset. Save as… creates a new preset and leaves the original unchanged.': 'زر "حفظ" يحدّث هذا الإعداد. "حفظ باسم" ينشئ إعدادًا جديدًا ويترك الأصلي دون تغيير.',
    'Search countries and cities…': 'ابحث عن الدول والمدن...',
    'Search for country / city': 'ابحث عن دولة / مدينة',
    'Search countries and cities': 'ابحث عن الدول والمدن',
    'Countries': 'الدول',
    'Cities': 'المدن',
    'Clear All': 'مسح الكل',
    'Save as…': 'حفظ باسم...',
    'Save': 'حفظ',
    'Delete all': 'حذف الكل',
    'Home preset': 'إعداد الرئيسية',
    'Clear home preset': 'مسح إعداد الرئيسية',
    'Set current view as Home': 'تعيين العرض الحالي كرئيسية',
    'Clear markers': 'مسح العلامات',
    'No scenes saved yet.': 'لا توجد مشاهد محفوظة بعد.',
    'Loading…': 'جاري التحميل...',
    'Loading...': 'جاري التحميل...',
    'PRESET CAMERA FLY': 'حركة كاميرا الإعداد',
    'PRESET CROSSFADE': 'تلاشي الإعدادات',
    'Open Scene Maker →': 'فتح صانع المشاهد →',
    'Open Scene Maker': 'فتح صانع المشاهد',
    'SCENE PANEL': 'لوحة المشهد',
    'Keep Scene Maker UI language, but force map labels to Arabic': 'أبق لغة واجهة لوحة المشهد كما هي، وعرّب تسميات الخريطة فقط',
    'Midpoint + country zoom': 'منتصف + تكبير الدولة',
    'Distance blend (gulf/world)': 'مزج المسافة (الخليج/العالم)',
    'Two-stage fly: zoom out → fly → zoom in': 'انتقال على مرحلتين: خروج → انتقال → دخول',
    'Two-stage mode': 'نمط المرحلتين',
    'Zoom out split': 'تقسيم الخروج',
    'Camera split:': 'تقسيم الكاميرا:',
    'Zoom out %': 'الخروج %',
    'Travel %': 'الانتقال %',
    'Zoom in %': 'الدخول %',
    'Fade lead': 'سبق التلاشي',
    'Fade out': 'تلاشي للخارج',
    'Fade in': 'تلاشي للداخل',
    'Fade in markers at once (same-basemap preset switches)': 'إظهار العلامات دفعة واحدة (لنفس نمط الخريطة)',
    'MARKERS': 'العلامات',
    'REGIONS': 'المناطق',
    'STORIES': 'القصص',
    'SCENES': 'المشاهد',
    SEARCH: 'بحث',
    COUNTRIES: 'الدول',
    CITIES: 'المدن',
    Opacity: 'الشفافية',
    Label: 'التسمية',
    Country: 'الدولة',
    'Save preset': 'حفظ الإعداد',
    'Preset:': 'الإعداد:',
    'On map:': 'على الخريطة:',
    '— Select preset —': '— اختر إعدادا —',
    'Search countries and cities...': 'ابحث عن الدول والمدن...',
    'Small world map in the corner. Orange shows the area the main map is viewing.': 'خريطة عالمية صغيرة في الزاوية. اللون البرتقالي يوضح منطقة عرض الخريطة الرئيسية.',
    'Smal world map in the corner. Orange shows the area the main map is viewing.': 'خريطة عالمية صغيرة في الزاوية. اللون البرتقالي يوضح منطقة عرض الخريطة الرئيسية.',
    Distance: 'المسافة',
    'New Scene Name': 'اسم المشهد الجديد',
    'Save As Copy': 'حفظ كنسخة',
    'Scene name…': 'اسم المشهد...',
    'Save Preset': 'حفظ الإعداد',
    'Preset name…': 'اسم الإعداد...',
    'Save as Preset…': 'حفظ كإعداد...',
    'Saving…': 'جارٍ الحفظ...',
    'Saved! ✓': 'تم الحفظ ✓',
    'Save failed': 'فشل الحفظ',
    'Delete scene': 'حذف المشهد',
    'Remove marker': 'إزالة العلامة',
    'No scenes in library yet. Save a scene first.': 'لا توجد مشاهد في المكتبة بعد. احفظ مشهدا أولا.',
    'Assign to Slot': 'تعيين إلى خانة',
    'Assign to slot': 'تعيين إلى خانة',
    '— Clear slot —': '— مسح الخانة —',
    countries: 'دول',
    cities: 'مدن',
    'A preset named': 'يوجد إعداد باسم'
  };
  const PHRASES_EN_BY_AR = (() => {
    const out = {};
    Object.keys(PHRASES_AR).forEach((en) => {
      const ar = PHRASES_AR[en];
      if (ar && !Object.prototype.hasOwnProperty.call(out, ar)) out[ar] = en;
    });
    return out;
  })();

  const ARABIC_COUNTRY_KEYS = ['NAME_AR', 'NAME_ARAB', 'NAME_ARABIC', 'ADMIN_AR', 'name_ar', 'name_arabic'];
  const ARABIC_CITY_KEYS = ['NAMEAR', 'NAME_AR', 'name_ar', 'NAME_ARAB', 'NAME_ARABIC'];
  const MARKER_TYPE_AR = {
    hospital: 'مستشفى',
    school: 'مدرسة',
    airport: 'مطار',
    port: 'ميناء',
    military: 'عسكري',
    base: 'قاعدة',
    checkpoint: 'نقطة تفتيش',
    crossing: 'معبر',
    refugee: 'لاجئون',
    camp: 'مخيم',
    bunker: 'ملجأ',
    factory: 'مصنع',
    industry: 'صناعة',
    radar: 'رادار',
    location: 'موقع',
    target: 'هدف',
    fire: 'حريق',
    explosion: 'انفجار',
    bridge: 'جسر',
    text: 'نص'
  };
  const MARKER_WORD_AR = {
    air: 'جوي',
    airport: 'مطار',
    base: 'قاعدة',
    border: 'حدود',
    bridge: 'جسر',
    bunker: 'ملجأ',
    camp: 'مخيم',
    capital: 'عاصمة',
    checkpoint: 'نقطة تفتيش',
    city: 'مدينة',
    crossing: 'معبر',
    depot: 'مستودع',
    drone: 'مسيرة',
    emergency: 'طوارئ',
    explosion: 'انفجار',
    factory: 'مصنع',
    fire: 'حريق',
    fuel: 'وقود',
    gate: 'بوابة',
    harbor: 'ميناء',
    hospital: 'مستشفى',
    hq: 'قيادة',
    industry: 'صناعة',
    junction: 'تقاطع',
    location: 'موقع',
    logistics: 'لوجستيات',
    marker: 'علامة',
    military: 'عسكري',
    naval: 'بحري',
    outpost: 'نقطة أمامية',
    pipeline: 'خط أنابيب',
    port: 'ميناء',
    radar: 'رادار',
    rail: 'سكك',
    railway: 'سكة حديد',
    refugee: 'لاجئون',
    route: 'مسار',
    school: 'مدرسة',
    sea: 'بحري',
    site: 'موقع',
    station: 'محطة',
    storage: 'تخزين',
    target: 'هدف',
    terminal: 'محطة',
    text: 'نص',
    tower: 'برج',
    traffic: 'مرور'
  };

  const listeners = new Set();
  const originalTextByNode = new WeakMap();
  const regionNamesAr = (() => {
    try { return new Intl.DisplayNames(['ar'], { type: 'region' }); } catch (_) { return null; }
  })();

  function isSceneUiArabicEnabled() {
    try { return !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.ui && window.TOUCH_CONFIG.ui.enableArabicSceneMaker === true); } catch (_) {}
    return false;
  }

  function normalizeLang(raw) {
    return String(raw || '').toLowerCase().startsWith('ar') ? 'ar' : 'en';
  }

  function getLang() {
    if (!isSceneUiArabicEnabled()) return 'en';
    try { return normalizeLang(localStorage.getItem(LS_KEY) || 'en'); } catch (_) { return 'en'; }
  }

  function isMapArabicOnly() {
    try { return localStorage.getItem(LS_MAP_AR_ONLY_KEY) === 'true'; } catch (_) { return false; }
  }

  function getMapLang() {
    return isMapArabicOnly() ? 'ar' : getLang();
  }

  function setLang(lang) {
    const next = isSceneUiArabicEnabled() ? normalizeLang(lang) : 'en';
    try { localStorage.setItem(LS_KEY, next); } catch (_) {}
    applyDocumentDirection(next);
    applyStaticTranslations();
    listeners.forEach((cb) => { try { cb(next); } catch (_) {} });
    try { window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { lang: next, mapLang: getMapLang(), mapArabicOnly: isMapArabicOnly() } })); } catch (_) {}
    return next;
  }

  function toggleLang() {
    if (!isSceneUiArabicEnabled()) return setLang('en');
    return setLang(getLang() === 'ar' ? 'en' : 'ar');
  }

  function setMapArabicOnly(enabled) {
    const on = !!enabled;
    try { localStorage.setItem(LS_MAP_AR_ONLY_KEY, on ? 'true' : 'false'); } catch (_) {}
    applyStaticTranslations();
    listeners.forEach((cb) => { try { cb(getLang()); } catch (_) {} });
    try { window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { lang: getLang(), mapLang: getMapLang(), mapArabicOnly: on } })); } catch (_) {}
    return on;
  }

  function applyDocumentDirection(lang) {
    const isAr = normalizeLang(lang) === 'ar';
    document.documentElement.lang = isAr ? 'ar' : 'en';
    // Keep global layout direction stable so toolbar structure never flips.
    document.documentElement.dir = 'ltr';
    document.body && document.body.classList.toggle('touch-lang-ar', isAr);
  }

  function t(key, vars) {
    const lang = getLang();
    const table = STRINGS[lang] || STRINGS.en;
    let out = table[key] || STRINGS.en[key] || key;
    if (vars && typeof vars === 'object') {
      Object.keys(vars).forEach((k) => {
        out = out.replace(new RegExp('\\{' + k + '\\}', 'g'), String(vars[k]));
      });
    }
    return out;
  }

  function textBySel(selector, value) {
    const el = document.querySelector(selector);
    if (el) el.textContent = value;
  }

  function setAttrBySel(selector, attr, value) {
    const el = document.querySelector(selector);
    if (el) el.setAttribute(attr, value);
  }
  function htmlBySel(selector, value) {
    const el = document.querySelector(selector);
    if (el) el.innerHTML = value;
  }

  function ensureToolbarButtonIconStructure(buttonId, svgHtml) {
    const btn = document.getElementById(buttonId);
    if (!btn) return;
    // If old translation pass replaced the whole button text, rebuild original structure.
    const hasSvg = !!btn.querySelector('svg');
    const hasIconDiv = !!btn.querySelector('.icon');
    if (!hasSvg && !hasIconDiv) {
      if (svgHtml) {
        btn.innerHTML = svgHtml;
      } else {
        btn.innerHTML = '<div class="icon"></div>';
      }
    }
  }

  function applyStaticTranslations() {
    const isAr = getLang() === 'ar';
    textBySel('.scene-panel-title', t('scenePanel'));
    textBySel('.scene-tab--basemap', t('basemapAppTab'));
    textBySel('.scene-tab--storymanager', t('storyManagerTab'));
    textBySel('.scene-tab--scenemaker', t('sceneMaker'));
    textBySel('.scene-tab--mediamanager', t('mediaManager'));
    textBySel('#touch-media-mgr-browse-lbl', isAr ? 'تصفح صور / فيديو…' : 'Browse images / video…');
    textBySel('#touch-media-mgr-dir-btn', t('mediaMgrImportFolder'));
    setAttrBySel('#touch-media-mgr-dir-btn', 'title', t('mediaMgrDirBtnTitle'));
    textBySel('#touch-media-mgr-refresh', isAr ? 'تحديث القائمة' : 'Refresh list');
    textBySel('.scene-subtab[data-subpane="fills"]', t('regions'));
    textBySel('.scene-subtab[data-subpane="markers"]', t('markers'));
    textBySel('.scene-subtab[data-subpane="presets"]', t('stories'));
    textBySel('#scene-login-link', t('login'));
    textBySel('#scene-logout-btn', t('logout'));
    textBySel('.scene-marker-box-style-card__title', t('markerBoxStyle'));
    textBySel('#scene-marker-box-fill-lbl', t('markerFill'));
    textBySel('#scene-marker-box-border-lbl', t('markerBorder'));
    textBySel('#scene-marker-box-marker-lbl', t('markerLabel'));
    textBySel('#scene-marker-box-width-lbl', t('markerBorderWidth'));
    textBySel('#scene-marker-box-stroke-lbl', t('markerBorderOnly'));
    // Toolbar: keep original icon/button structure; translate labels via accessibility attrs only.
    const mapSvgIds = Array.isArray(window.TOUCH_MAP_SVG_TOOLBAR_IDS) ? window.TOUCH_MAP_SVG_TOOLBAR_IDS : [];
    mapSvgIds.forEach((id, idx) => {
      ensureToolbarButtonIconStructure(id);
      if (id === 'map-svg-01') {
        setAttrBySel('#' + id, 'aria-label', isAr ? 'تكبير' : 'Zoom in');
        setAttrBySel('#' + id, 'title', isAr ? 'تكبير' : 'Zoom in');
        return;
      }
      if (id === 'map-svg-22') {
        setAttrBySel('#' + id, 'aria-label', isAr ? 'تصغير' : 'Zoom out');
        setAttrBySel('#' + id, 'title', isAr ? 'تصغير' : 'Zoom out');
        return;
      }
      {
        const flagSlot = (typeof window !== 'undefined' && window.TOUCH_FLAG_MAP_SVG_SLOT) || 'map-svg-20';
        const isFlagCell =
          id === flagSlot ||
          (typeof window.TOUCH_isFlagPickerMapSvgTool === 'function' && window.TOUCH_isFlagPickerMapSvgTool(id));
        if (isFlagCell) {
          const lbl = isAr ? 'علامات الأعلام' : 'Flag markers';
          setAttrBySel('#' + id, 'aria-label', lbl);
          setAttrBySel('#' + id, 'title', lbl);
          return;
        }
      }
      if (id === 'map-svg-12') {
        setAttrBySel('#' + id, 'aria-label', isAr ? 'تراجع' : 'Undo');
        setAttrBySel('#' + id, 'title', isAr ? 'تراجع' : 'Undo');
        return;
      }
      if (id === 'map-svg-11') {
        setAttrBySel('#' + id, 'aria-label', isAr ? 'مسح الكل' : 'Clear all');
        setAttrBySel('#' + id, 'title', isAr ? 'مسح الكل' : 'Clear all');
        return;
      }
      const slot = idx + 1;
      const arLbl = 'أيقونة خريطة ' + slot;
      const enLbl = 'Map icon ' + slot;
      setAttrBySel('#' + id, 'aria-label', isAr ? arLbl : enLbl);
      setAttrBySel('#' + id, 'title', isAr ? arLbl : enLbl);
    });
    textBySel('#flag-picker-panel-label', isAr ? 'الأعلام' : 'Flags');
    textBySel('#toolbar-modular-scenes-label', t('stories'));
    ensureToolbarButtonIconStructure('tool-draw');
    const drawLbl = t('toolbarDraw');
    setAttrBySel('#tool-draw', 'aria-label', drawLbl);
    setAttrBySel('#tool-draw', 'title', drawLbl);
    const scenePanelToolLbl = t('scenePanelToolbar');
    if (document.getElementById('scene-panel-btn')) {
      setAttrBySel('#scene-panel-btn', 'aria-label', scenePanelToolLbl);
      setAttrBySel('#scene-panel-btn', 'title', scenePanelToolLbl);
    }

    // Scene panel explicit copy (avoid fragile phrase matching).
    textBySel('#scene-default-basemap-title', t('defaultBasemapAppTitle'));
    textBySel('#scene-default-basemap-hint', t('defaultBasemapAppHint'));
    textBySel('#scene-greyscale-label', isAr ? 'تدرج رمادي' : 'Greyscale');
    textBySel('#scene-greyscale-strength-label', isAr ? 'شدة التدرج الرمادي' : 'Greyscale strength');
    textBySel('#scene-map-brightness-label', isAr ? 'سطوع الخريطة' : 'Map brightness');
    textBySel('#scene-basemap-extended-summary-text', isAr
      ? 'إعدادات موسعة: التسميات والنص المخصص وحركة الإعداد'
      : 'Extended Settings: labels, custom text & preset motion');
    textBySel('#scene-ruler-color-label', isAr ? 'لون المسطرة' : 'Ruler color');
    textBySel('#scene-map-label-styles-title', isAr ? 'أنماط تسميات الخريطة' : 'MAP LABEL STYLES');
    textBySel('#lcp-locator-label', isAr ? 'المحدد' : 'Locator');
    textBySel('#lcp-coast-label', isAr ? 'الساحل' : 'Coast');
    textBySel('#lcp-coast-link-label', isAr ? 'ربط مع الحدود' : 'Link to borders');
    textBySel('#lcp-overview-hint', isAr ? 'خريطة عالمية صغيرة في الزاوية. اللون البرتقالي يوضح منطقة عرض الخريطة الرئيسية.' : 'Small world map in the corner. Orange shows the area the main map is viewing.');
    textBySel('#lcp-overview-extra-text', isAr ? 'إخفاء بعد الخمول' : 'Hide after idle');
    textBySel('#lcp-reset', isAr ? 'إعادة الافتراضي' : 'Reset to defaults');
    textBySel('#scene-basemap-custom-labels-heading', isAr ? 'تسميات مخصصة' : 'CUSTOM LABELS');
    textBySel('#scene-add-custom-label-btn', isAr ? '+ إضافة تسمية' : '+ Add label');
    textBySel('#scene-preset-fly-title', isAr ? 'انتقالات المشهد' : 'SCENE TRANSITIONS');
    textBySel('#scene-preset-motion-hint', isAr ? 'سرعة طيران واحدة للكاميرا؛ تلاشٍ منفصل للتظليلات والتسميات والعلامات.' : 'One fly speed for the camera; separate fades for fills, labels, and markers.');
    textBySel('#scene-fly-duration-label', isAr ? 'مدة الطيران' : 'Fly duration');
    textBySel('#preset-motion-advanced-summary-text', isAr ? 'كاميرا متقدمة' : 'Advanced camera');
    textBySel('#preset-motion-advanced-hint', isAr ? 'عرض واسع اختياري: تكبير بعيدًا، تحريك، ثم تكبير للداخل — للقفزات الكبيرة فقط.' : 'Optional wide view: zoom out, pan, then zoom in — only for large jumps.');
    textBySel('#scene-two-stage-fly-label', isAr ? 'عرض واسع بين المشاهد' : 'Wide view between scenes');
    textBySel('#scene-two-stage-mode-label', isAr ? 'نمط العرض الواسع' : 'Wide view style');
    textBySel('#scene-midpoint-country-zoom-label', isAr ? 'تكبير المنتصف' : 'Midpoint zoom');
    textBySel('#scene-min-wide-zoom-label', isAr ? 'أقرب زوم واسع (مسافة)' : 'Closest wide zoom (distance)');
    textBySel('#scene-zoom-mode-midpoint-option', isAr ? 'منتصف الدولة' : 'Country midpoint');
    textBySel('#scene-zoom-mode-distance-option', isAr ? 'قريب / بعيد (مسافة)' : 'Near / far (distance)');
    textBySel('#scene-fade-lead-label', isAr ? 'بدء التلاشي للداخل مبكرًا' : 'Fade-in lead');
    textBySel('#scene-fade-out-label', isAr ? 'تلاشي للخارج' : 'Fade out');
    textBySel('#scene-fade-in-label', isAr ? 'تلاشي للداخل' : 'Fade in');
    textBySel('#scene-fade-markers-parallel-label', isAr ? 'إظهار العلامات معًا' : 'Fade in markers together');
    textBySel('#scene-open-fills-btn', isAr ? 'فتح صانع المشاهد →' : 'Open Scene Maker →');
    textBySel('#scene-show-live-toolbar-markers-lbl', t('sceneShowLiveToolbarMarkers'));
    textBySel('#scene-basemap-templates-title', t('basemapTemplatesTitle'));
    textBySel('#scene-basemap-templates-hint', t('basemapTemplatesHint'));
    textBySel('#scene-basemap-template-apply', t('basemapTemplateApply'));
    textBySel('#scene-basemap-template-save', t('basemapTemplateSave'));
    textBySel('#scene-basemap-template-duplicate', t('basemapTemplateDuplicate'));
    textBySel('#scene-basemap-template-delete', t('basemapTemplateDelete'));
    textBySel('#scene-basemap-template-modal-title', t('basemapTemplateModalTitle'));
    textBySel('#scene-basemap-template-name-lbl', t('basemapTemplateNameLbl'));
    textBySel('#scene-basemap-template-include-label', t('basemapTemplateIncludeLbl'));
    textBySel('#scene-basemap-tpl-inc-type-lbl', t('basemapTplIncType'));
    textBySel('#scene-basemap-tpl-inc-appearance-lbl', t('basemapTplIncAppearance'));
    textBySel('#scene-basemap-tpl-inc-extended-lbl', t('basemapTplIncExtended'));
    textBySel('#scene-basemap-tpl-inc-marker-graphics-lbl', t('basemapTplIncMarkerGraphics'));
    textBySel('#scene-basemap-tpl-inc-marker-build-lbl', t('basemapTplIncMarkerBuild'));
    textBySel('#scene-basemap-tpl-inc-text-labels-lbl', t('basemapTplIncTextLabels'));
    textBySel('#scene-basemap-tpl-inc-lock-lbl', t('basemapTplIncLock'));
    textBySel('#scene-basemap-tpl-inc-max-scenes-lbl', t('basemapTplIncMaxScenes'));
    textBySel('#scene-basemap-tpl-inc-preset-motion-lbl', t('basemapTplIncPresetMotion'));
    textBySel('#scene-mapbox-globe-label', t('mapboxGlobeProjectionLbl'));
    textBySel('#scene-mapbox-terrain-label', t('mapboxTerrain3dLbl'));
    textBySel('#scene-basemap-tpl-shared-lbl', t('basemapTemplateSharedLbl'));
    textBySel('#scene-basemap-tpl-shared-hint', t('basemapTemplateSharedHint'));
    textBySel('#scene-basemap-template-modal-cancel', t('basemapTemplateModalCancel'));
    textBySel('#scene-basemap-template-modal-confirm', t('basemapTemplateModalConfirm'));
    textBySel('#transition-effect-snappy', isAr ? 'سريع' : 'Snappy');
    textBySel('#transition-effect-balanced', isAr ? 'متوازن' : 'Balanced');
    textBySel('#transition-effect-cinematic', isAr ? 'سينمائي' : 'Cinematic');
    ['#transition-effect-snappy', '#transition-effect-balanced', '#transition-effect-cinematic'].forEach((sel) => {
      const btn = document.querySelector(sel);
      if (!btn) return;
      if (btn.classList.contains('scene-transition-effect-btn--active')) {
        btn.textContent = '✓ ' + btn.textContent + ' (' + t('selected') + ')';
      }
    });
    setAttrBySel('#ch-search-input', 'placeholder', isAr ? 'ابحث عن الدول والمدن...' : 'Search countries and cities…');
    textBySel('#ch-clear-all', isAr ? 'مسح الكل' : 'Clear All');
    textBySel('#ch-fill-flag-mode-lbl', isAr ? 'تعبئة بالعلم' : 'Fill with flag');
    textBySel('#ch-fill-flag-mode-note', isAr
      ? 'يستبدل تعبئة اللون: علم واحد مقصوص حسب الحدود (تغطية كاملة)؛ التسميات من flagcdn.com (شبكة).'
      : 'Replaces color fill: one flag per country, clipped to borders (cover); labels from flagcdn.com (network).');
    textBySel('#scene-marker-defaults-extended-summary-text', isAr
      ? 'إعدادات موسعة: تسميات العلامات والنص ونمط الأيقونة'
      : 'Extended settings: marker labels, text labels & icon style');
    textBySel('#scene-mstyle-head-pill', isAr ? 'الخلفية' : 'Pill');
    textBySel('#scene-mstyle-head-fill-color', isAr ? 'لون الخلفية' : 'Fill color');
    textBySel('#scene-mstyle-head-text-color', isAr ? 'لون النص' : 'Text color');
    textBySel('#scene-mstyle-head-textpx', isAr ? 'النص px' : 'Text px');
    textBySel('#scene-mstyle-head-marker', isAr ? 'إزاحة التسمية' : 'Label offset');
    textBySel('#scene-mstyle-head-pillpad', isAr ? 'حشو الخلفية' : 'Pill padding');
    textBySel('#scene-mstyle-head-ms-fill', isAr ? 'تعبئة' : 'Fill');
    textBySel('#scene-mstyle-head-ms-border', isAr ? 'حد' : 'Border');
    textBySel('#scene-mstyle-head-ms-marker', isAr ? 'رمز' : 'Marker');
    textBySel('#scene-mstyle-head-ms-borderpx', isAr ? 'سمك الحد' : 'Border px');
    textBySel('#scene-mstyle-head-ms-size', isAr ? 'الحجم %' : 'Size %');
    textBySel('#scene-mstyle-head-ms-stroke', isAr ? 'الخلفية' : 'Pill');
    textBySel('#scene-graphics-opacity-lbl', isAr ? 'شفافية قرص التسمية' : 'Label pill opacity');
    textBySel('#scene-graphics-op-markers-lbl', isAr ? 'العلامات' : 'Markers');
    textBySel('#scene-graphics-op-marker-labels-lbl', isAr ? 'تسميات العلامات' : 'Marker labels');
    textBySel('#scene-graphics-op-text-labels-lbl', isAr ? 'تسميات النص' : 'Text labels');
    textBySel('#scene-graphics-op-country-lbl', isAr ? 'الدول' : 'Country');
    textBySel('#scene-graphics-op-city-lbl', isAr ? 'المدن' : 'City');
    textBySel('#scene-graphics-op-capital-lbl', isAr ? 'العواصم' : 'Capital');
    textBySel('#scene-graphics-op-custom-lbl', isAr ? 'مخصص' : 'Custom');
    textBySel('#scene-mstyle-row-markers', isAr ? 'تسميات العلامات' : 'Marker labels');
    textBySel('#scene-mstyle-row-labels', isAr ? 'تسميات النص' : 'Text labels');
    textBySel('#scene-mstyle-row-marker-size', isAr ? 'نمط العلامة' : 'Marker style');
    textBySel('#sm-edit-marker-title', isAr ? 'تعديل العلامة' : 'Edit marker');
    textBySel('#sm-edit-lat-lbl', isAr ? 'خط العرض' : 'Latitude');
    textBySel('#sm-edit-lng-lbl', isAr ? 'خط الطول' : 'Longitude');
    textBySel('#sm-edit-latlng-hint', isAr
      ? 'موضع الأيقونة (درجات عشرية). تبقى حبة التسمية بإزاحتها.'
      : 'Icon position (decimal degrees). Label pill keeps its offset.');
    textBySel('#sm-edit-show-pill-lbl', isAr ? 'إظهار الخلفية' : 'Show pill');
    textBySel('#sm-edit-pill-lbl', isAr ? 'خلفية الحبة' : 'Pill BG');
    textBySel('#sm-edit-pill-text-color-lbl', isAr ? 'لون النص' : 'Text color');
    textBySel('#sm-edit-border-only-lbl', isAr ? 'خلفية العلامة' : 'Marker pill');
    textBySel('#sm-edit-box-fill-lbl', isAr ? 'تعبئة الصندوق' : 'Box fill');
    textBySel('#sm-edit-box-border-lbl', isAr ? 'حد الصندوق' : 'Box border');
    textBySel('#sm-edit-borderpx-lbl', isAr ? 'سمك الحد' : 'Border px');
    textBySel('#sm-edit-iconcolor-lbl', isAr ? 'لون الرمز' : 'Icon color');
    textBySel('#sm-edit-size-lbl', isAr ? 'حجم التسمية' : 'Label size');
    textBySel('#sm-edit-pos-lbl', isAr ? 'الموضع' : 'Pos');
    textBySel('#sm-edit-markersize-lbl', isAr ? 'حجم الأيقونة' : 'Marker size');
    textBySel('#sm-edit-textarea-lbl', isAr ? 'النص' : 'Text');
    textBySel('#scene-markers-clear-all', isAr ? 'مسح كل العلامات' : 'Clear all markers');
    textBySel('#scene-markers-show-all-label', isAr ? 'إظهار قائمة كل العلامات' : 'Show all markers list');

    localizeDomPhrases();
    const toggle = document.getElementById('scene-lang-toggle');
    if (toggle) {
      toggle.style.display = isSceneUiArabicEnabled() ? '' : 'none';
      const lang = getLang();
      toggle.setAttribute('title', lang === 'ar' ? 'Switch to English' : 'التبديل إلى العربية');
      toggle.setAttribute('aria-label', toggle.getAttribute('title') || 'Language');
      const chip = toggle.querySelector('.scene-lang-toggle__text');
      if (chip) chip.textContent = lang === 'ar' ? 'EN' : 'AR';
      const icon = toggle.querySelector('.scene-lang-toggle__icon');
      if (icon) icon.textContent = '🌐';
    }
    const mapOnlyToggle = document.getElementById('scene-map-ar-only-toggle');
    if (mapOnlyToggle) {
      if (!mapOnlyToggle._touchMapOnlyBound) {
        mapOnlyToggle._touchMapOnlyBound = true;
        let lastMapOnlyToggleTs = 0;
        const onMapOnlyToggle = (e) => {
          const now = Date.now();
          // Touch devices can emit touchend + click for one tap.
          // Guard so one user action toggles exactly once.
          if (now - lastMapOnlyToggleTs < 260) return;
          lastMapOnlyToggleTs = now;
          if (e) {
            e.preventDefault();
            e.stopPropagation();
          }
          setMapArabicOnly(!isMapArabicOnly());
        };
        mapOnlyToggle.addEventListener('click', onMapOnlyToggle);
        mapOnlyToggle.addEventListener('touchend', onMapOnlyToggle, { passive: false });
      }
      const on = isMapArabicOnly();
      const label = on ? 'EN' : 'عربي';
      mapOnlyToggle.innerHTML = '<span class="scene-map-ar-only-toggle__icon" aria-hidden="true">🌐</span><span class="scene-map-ar-only-toggle__text">' + label + '</span>';
      mapOnlyToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
      mapOnlyToggle.classList.toggle('scene-map-ar-only-toggle--active', on);
      mapOnlyToggle.setAttribute('title', isAr ? 'أبق لغة واجهة لوحة المشهد كما هي، وعرّب تسميات الخريطة فقط' : 'Keep Scene panel UI language, but force map labels to Arabic');
    }
  }

  function localizeDomPhrases() {
    const isAr = getLang() === 'ar';
    const roots = [
      document.getElementById('scene-panel'),
      document.getElementById('label-colour-panel'),
      document.getElementById('pm-panel'),
      document.body
    ].filter(Boolean);
    roots.forEach((root) => {
      walkTextNodes(root, (node) => {
        const currentRaw = String(node.nodeValue || '');
        const currentTrimmed = currentRaw.replace(/\s+/g, ' ').trim();
        if (!originalTextByNode.has(node)) {
          // If first seen while Arabic is active, try recovering canonical English from inverse phrase map.
          const seeded = (isAr && currentTrimmed)
            ? (lookupPhraseEn(currentTrimmed) || currentRaw)
            : currentRaw;
          originalTextByNode.set(node, seeded);
        }
        const original = String(originalTextByNode.get(node) || '');
        const raw = String(original).replace(/\s+/g, ' ');
        const trimmed = raw.trim();
        if (!trimmed) return;
        const base = trimmed;
        if (isAr) {
          const tr = lookupPhraseAr(base);
          if (tr) node.nodeValue = raw.replace(trimmed, tr);
          else node.nodeValue = node.nodeValue;
        } else {
          // Primary path: restore original captured English.
          // Fallback: if original was incorrectly captured in Arabic, map current Arabic phrase back to English.
          const currentNorm = String(node.nodeValue || '').replace(/\s+/g, ' ').trim();
          const fallbackEn = currentNorm ? lookupPhraseEn(currentNorm) : null;
          node.nodeValue = fallbackEn ? String(node.nodeValue || '').replace(currentNorm, fallbackEn) : original;
        }
      });
    });
  }

  function lookupPhraseAr(base) {
    if (PHRASES_AR[base]) return PHRASES_AR[base];
    // Normalize common punctuation differences so dynamic help strings still translate.
    const normalized = String(base || '')
      .replace(/…/g, '...')
      .replace(/[–—]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    return PHRASES_AR[normalized] || null;
  }

  function lookupPhraseEn(base) {
    if (PHRASES_EN_BY_AR[base]) return PHRASES_EN_BY_AR[base];
    const normalized = String(base || '')
      .replace(/…/g, '...')
      .replace(/[–—]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    return PHRASES_EN_BY_AR[normalized] || null;
  }

  function walkTextNodes(root, cb) {
    if (!root) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let n = w.nextNode();
    while (n) {
      cb(n);
      n = w.nextNode();
    }
  }

  function countryName(englishName, iso2Or3, props, forceArabic) {
    if (!forceArabic && getLang() !== 'ar') return englishName;
    for (const k of ARABIC_COUNTRY_KEYS) {
      const v = props && props[k];
      if (v != null && String(v).trim()) return String(v).trim();
    }
    const iso = String(iso2Or3 || '').toUpperCase();
    if (regionNamesAr && iso.length === 2) {
      const n = regionNamesAr.of(iso);
      if (n && n !== iso) return n;
    }
    return transliterateToArabic(englishName);
  }

  function cityName(englishName, props, forceArabic) {
    if (!forceArabic && getLang() !== 'ar') return englishName;
    for (const k of ARABIC_CITY_KEYS) {
      const v = props && props[k];
      if (v != null && String(v).trim()) return String(v).trim();
    }
    return transliterateToArabic(englishName);
  }

  function markerTypeLabel(typeKey, fallbackLabel) {
    if (getLang() !== 'ar') return fallbackLabel || typeKey;
    const key = String(typeKey || '').toLowerCase();
    if (MARKER_TYPE_AR[key]) return MARKER_TYPE_AR[key];
    const source = String(fallbackLabel || typeKey || '').trim();
    if (!source) return '';
    const fromWords = autoTranslateMarkerLabel(source);
    return fromWords || transliterateToArabic(source);
  }

  function splitMarkerWords(label) {
    return String(label || '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .replace(/[^\w\s]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  function autoTranslateMarkerLabel(label) {
    const words = splitMarkerWords(label).map(w => w.toLowerCase());
    if (!words.length) return '';
    const out = words.map((w) => MARKER_WORD_AR[w] || null);
    const known = out.filter(Boolean).length;
    if (known === words.length) return out.join(' ');
    if (known >= Math.ceil(words.length / 2)) {
      // Keep partially translated labels readable when only some words are known.
      return words.map((w, i) => out[i] || transliterateToArabic(w)).join(' ');
    }
    return '';
  }

  function transliterateToArabic(text) {
    const map = {
      a: 'ا', b: 'ب', c: 'ك', d: 'د', e: 'ي', f: 'ف', g: 'ج', h: 'ه', i: 'ي', j: 'ج',
      k: 'ك', l: 'ل', m: 'م', n: 'ن', o: 'و', p: 'ب', q: 'ق', r: 'ر', s: 'س', t: 'ت',
      u: 'و', v: 'ف', w: 'و', x: 'كس', y: 'ي', z: 'ز'
    };
    const chunks = splitMarkerWords(text);
    if (!chunks.length) return String(text || '');
    return chunks.map((word) => {
      const low = word.toLowerCase();
      let out = '';
      for (let i = 0; i < low.length; i++) {
        const ch = low[i];
        out += map[ch] || ch;
      }
      return out;
    }).join(' ');
  }

  function onChange(cb) {
    if (typeof cb !== 'function') return () => {};
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  applyDocumentDirection(getLang());

  window.TOUCH_I18N = {
    CHANGE_EVENT,
    getLang,
    isSceneUiArabicEnabled,
    getMapLang,
    isMapArabicOnly,
    setLang,
    setMapArabicOnly,
    toggleLang,
    t,
    onChange,
    applyStaticTranslations,
    countryName,
    cityName,
    markerTypeLabel
  };
})();
