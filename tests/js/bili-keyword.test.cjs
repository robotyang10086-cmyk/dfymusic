const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const BK = require("../../player/renderer/bili-keyword.js");

test("extractSongInfo prefers the Japanese original title over translations", () => {
  const bets = BK.extractSongInfo(
    { name: "【中字】優里 - ベテルギウス - 参宿四", singer: "搬运号" },
    null
  );
  assert.equal(bets.title, "ベテルギウス");
  assert.equal(bets.artist, "優里");
  assert.equal(bets.queries[0], "ベテルギウス 優里");

  const monster = BK.extractSongInfo(
    { name: "YOASOBI 怪物 (Monster) Official Music Video", singer: "Ayase-YOASOBI" },
    null
  );
  assert.equal(monster.title, "怪物");
  assert.equal(monster.artist, "YOASOBI");
  assert.ok(monster.queries.includes("Monster YOASOBI"));

  const idol = BK.extractSongInfo(
    { name: "YOASOBI アイドル(Idol) Official Music Video", singer: "Ayase-YOASOBI" },
    null
  );
  assert.equal(idol.title, "アイドル");

  const kaikai = BK.extractSongInfo(
    { name: "Aimer -「残響散歌」(TV动画《鬼灭之刃》OP)", singer: "索尼音乐中国" },
    null
  );
  assert.equal(kaikai.title, "残響散歌");
  assert.equal(kaikai.artist, "Aimer");
});

test("extractSongInfo extracts artists from title prefixes, brackets and hyphens", () => {
  const cheng = BK.extractSongInfo(
    { name: "程响《四季予你》饭制MV，送你三月的风六月的雨！", singer: "音乐老友" },
    null
  );
  assert.equal(cheng.title, "四季予你");
  assert.equal(cheng.artist, "程响");
  assert.equal(cheng.queries[0], "四季予你 程响");

  const silent = BK.extractSongInfo(
    { name: "【Silent Siren】［MV中字］八月之夜 (20150805)【无声警铃字幕组】", singer: "钟参" },
    null
  );
  assert.equal(silent.title, "八月之夜");
  assert.equal(silent.artist, "Silent Siren");

  const deco = BK.extractSongInfo(
    { name: "DECO*27 - 妄想感伤代偿联盟", singer: "初音未来V4C" },
    null
  );
  assert.equal(deco.title, "妄想感伤代偿联盟");
  assert.equal(deco.artist, "DECO*27");

  const perfect = BK.extractSongInfo(
    { name: "明透 Op.4 - インパーフェクト/Imperfect【原创歌曲MV】", singer: "明透_琶舞" },
    null
  );
  assert.equal(perfect.title, "インパーフェクト");
  assert.equal(perfect.artist, "明透");

  const hachi = BK.extractSongInfo(
    { name: "【ツユ/搬运/中字】- 忠犬ハチ MV (TUYU - Faithful dog \"Hachi\")", singer: "腦ke詷" },
    null
  );
  assert.equal(hachi.title, "忠犬ハチ");
  assert.equal(hachi.artist, "ツユ");
});

test("extractSongInfo removes version credits and noisy descriptions, keeping fallback queries", () => {
  const golden = BK.extractSongInfo(
    { name: "Golden Ray(中文字幕) / 春卷饭 feat.初音未来(VOCALOID ver.)", singer: "春卷饭harumakigohan" },
    null
  );
  assert.equal(golden.title, "Golden Ray");
  assert.ok(golden.artists.includes("春卷饭"));

  const summer = BK.extractSongInfo(
    { name: "Summer Dream (feat. Chevy)【MV】", singer: "KiraraMagic" },
    null
  );
  assert.equal(summer.title, "Summer Dream");
  assert.ok(summer.artists.includes("Chevy"));

  const rumors = BK.extractSongInfo(
    {
      name: "《Rumors》轻松愉快的曲风，上口的旋律，让人心情愉悦，满满的活力，爱你喜欢你，想和你发生一切故事",
      singer: "意西西贝",
    },
    null
  );
  assert.equal(rumors.title, "Rumors");
  assert.equal(rumors.queries[0], "Rumors");

  const star = BK.extractSongInfo(
    { name: "“这间奏怎么这么好听的呀”！星と僕らと (tofubeats Remix)", singer: "饿了的白熊" },
    null
  );
  assert.equal(star.title, "星と僕らと");

  const snow = BK.extractSongInfo(
    { name: "SnowMix♪ / まらしぃ feat. 初音未来", singer: "初音未来_Crypton" },
    null
  );
  assert.equal(snow.title, "SnowMix♪");
  assert.ok(snow.queries.some((q) => q.includes("まらしぃ")));
});

test("parseSelectionLabel handles QQ slash format and other dash labels", () => {
  assert.deepEqual(
    BK.parseSelectionLabel({ source: "qq", label: "0. 都落ち / ヨルシカ" }),
    { title: "都落ち", artist: "ヨルシカ" }
  );
  assert.deepEqual(
    BK.parseSelectionLabel({ source: "kugou", label: "STYX HELIX - MYTH & ROID" }),
    { title: "STYX HELIX", artist: "MYTH & ROID" }
  );
  const info = BK.extractSongInfo(
    { name: "金盏花", singer: "爱缪" },
    null,
    { source: "qq", label: "0. マリーゴールド / 爱缪" }
  );
  assert.equal(info.queries[0], "マリーゴールド 爱缪");
});

test("extractSongInfo uses video description credits and tags to recover canonical Japanese metadata", () => {
  const marigold = BK.extractSongInfo(
    { name: "金盏花", singer: "爱缪" },
    {
      desc: "マリーゴールド (金盏花) - Aimyon(爱缪)\n作词/作曲 : Aimyon(爱缪)",
      tags: ["日语", "日语MV", "金盏花", "マリーゴールド", "あいみょん", "Aimyon", "爱缪", "万寿菊"],
    }
  );
  assert.equal(marigold.title, "マリーゴールド");
  assert.ok(marigold.artists.includes("爱缪"));
  assert.equal(marigold.queries[0], "マリーゴールド 爱缪");
  assert.ok(marigold.queries.some((q) => q.includes("マリーゴールド")));
  assert.ok(marigold.queries.some((q) => q.includes("金盏花")));

  const kuu = BK.extractSongInfo(
    { name: "【初音ミク ＆ 可不】成为空【MIMI】", singer: "羊小星" },
    { desc: "Music : MIMI @mimi_3mi", tags: ["初音ミク", "MIMI", "くうになる", "可不"] }
  );
  assert.equal(kuu.title, "くうになる");
  assert.ok(kuu.queries[0].includes("くうになる"));
  assert.ok(kuu.queries[0].includes("MIMI"));
  assert.ok(kuu.queries.some((q) => q.includes("成为空")));

  const seiza = BK.extractSongInfo(
    { name: "【中日歌词/官方MV】「若能化作星座」结束乐队／ tvアニメ「孤独摇滚」第12話劇中曲", singer: "Mikoi_" },
    {
      desc: "",
      tags: ["发现《星座になれたら》", "結束バンド", "星座になれたら", "ぼっち ざ ろっく", "孤独摇滚", "中日歌词"],
    }
  );
  assert.equal(seiza.title, "星座になれたら");
  assert.equal(seiza.artist, "結束バンド");
  assert.equal(seiza.queries[0], "星座になれたら 結束バンド");

  const aiko = BK.extractSongInfo(
    { name: "【初音ミク】 愛言叶 [deco*27]", singer: "国王P" },
    { desc: "", tags: ["DECO*27", "愛言葉", "vocaloid伝说入り", "VOCALOID"] }
  );
  assert.equal(aiko.title, "愛言葉");
  assert.ok(aiko.artists.some((x) => BK.compact(x) === "deco27"));

  const august = BK.extractSongInfo(
    { name: "【Silent Siren】［MV中字］八月之夜 (20150805)【无声警铃字幕组】", singer: "钟参" },
    { desc: "", tags: ["SILENT SIREN", "八月の夜", "日语MV", "中文字幕", "PV"] }
  );
  assert.equal(august.title, "八月の夜");
  assert.equal(august.artist, "Silent Siren");
});

test("recent regression cases keep the original title and ignore wrong auto-tags", () => {
  const lucky = BK.extractSongInfo(
    {
      name: "“路上听，走路都是连跳带蹦的”Ⅰ《Lucky Strike》Ⅰ日推歌单",
      singer: "Mariaの小屋",
    },
    {
      desc: "-",
      tags: ["发现《Lucky Strike》", "音乐分享官", "BGM", "音乐推荐", "歌曲", "小众", "歌单", "路上", "走路", "都是", "日推歌单"],
    }
  );
  assert.equal(lucky.title, "Lucky Strike");
  assert.equal(lucky.queries[0], "Lucky Strike");

  const together = BK.extractSongInfo(
    { name: "【2018拜年祭单品】与你同行~B With U~ - Dance Lesson", singer: "哔哩哔哩拜年纪" },
    {
      desc: "作曲：kz（livetune）\n作词：苍十三\n演唱：幽舞越山\n动画制作：\n暗中观察/荼荼丸",
      tags: ["发现《与你同行B~with~U》", "哔哩哔哩(゜-゜)つロ 干杯~", "B WITH U", "与你同行", "荼荼丸", "音乐"],
    }
  );
  assert.match(together.title, /与你同行/);
  assert.equal(together.artist, "幽舞越山");
  assert.ok(together.queries[0].includes("幽舞越山"));

  const fuw = BK.extractSongInfo(
    { name: "ふわり(feat.MIMI,可不,初音ミク)", singer: "百合咲奈奈" },
    {
      desc: "sm41937556\nmusic:MIMI\nProduce By ESHIKARA",
      tags: ["发现《くうになる(feat. 可不)》", "MIMI", "ESHIKARA"],
    }
  );
  assert.equal(fuw.title, "ふわり");
  assert.ok(fuw.queries[0].includes("MIMI"));
  assert.ok(!fuw.queries[0].includes("くうになる"));
  assert.ok(fuw.aliases.includes("くうになる"));
  assert.ok(fuw.queries.slice(1).some((q) => q.includes("くうになる")));

  const goodbye = BK.extractSongInfo(
    { name: "存流 Op.3 - さよなら/再见【原创歌曲MV】", singer: "明透_琶舞" },
    { desc: "「さよなら」\n歌: 存流\n作詞・作曲・編曲: 水野あつ", tags: ["存流", "原创"] }
  );
  assert.equal(goodbye.title, "さよなら");
  assert.equal(goodbye.artist, "存流");
  assert.equal(goodbye.queries[0], "さよなら 存流");

  const no1 = BK.extractSongInfo(
    { name: "No.1", singer: "夏川椎菜/HoneyWorks" },
    {
      desc: "歌：mona（CV：夏川椎菜）\n作詞：shito, Gom\n作曲：shito\n編曲：HoneyWorks",
      tags: ["成海聖奈", "HONEYWORKS", "夏川椎菜", "HoneyWorks", "ワタシノテンシ", "mona"],
    }
  );
  assert.equal(no1.title, "No.1");
  assert.equal(no1.artist, "夏川椎菜");
  assert.equal(no1.queries[0], "No.1 夏川椎菜");

  const fish = BK.extractSongInfo(
    { name: "【中日歌词/第3话插曲/完整版】「无声之鱼」TOGENASHI TOGEARI【无损音质】", singer: "Aki惊蛰" },
    { desc: "", tags: ["发现《声なき魚 (新川崎（仮）)》", "声なき魚", "トゲナシトゲアリ", "完整版"] }
  );
  assert.equal(fish.title, "声なき魚");
  assert.ok(!fish.title.includes(")"));

  const apology = BK.extractSongInfo(
    { name: "【春茶】【謝罪】お話したいことがあります。丨終電間際≦オンライン。", singer: "春茶应援会" },
    {
      desc: "https://youtu.be/HWlcpvmtu4Q\n- 演唱 -  春茶 ＠HARUTYA1226\n- 作词 & 编曲 -  sakuma. ＠_Sakuma0331\n- 插画 -  ナナカワ 🕊＠7_kawa\n- 项目策划 -  株式会社シハツ",
      tags: ["春茶"],
    }
  );
  assert.notEqual(apology.title, "插画");
  assert.match(apology.title, /お話したいことがあります|終電間際/);
  assert.ok(apology.queries[0].includes("春茶"));

  const mother = BK.extractSongInfo(
    { name: "【4K30FPS修复】周杰伦 - 听妈妈的话 MV修复版", singer: "zyl2012_音乐无限" },
    {
      desc: "转载自我自己修复\nDVD修复伪1080P，替换音频为高音质",
      tags: ["发现《听妈妈的话》", "周杰伦", "叶惠美", "Jay", "说好不哭", "小朋友你是否有很多问号"],
    }
  );
  assert.equal(mother.title, "听妈妈的话");
  assert.equal(mother.artist, "周杰伦");
  assert.equal(mother.queries[0], "听妈妈的话 周杰伦");

  const autoMarigold = BK.extractSongInfo(
    { name: "金盏花", singer: "爱缪" },
    { desc: "", tags: ["发现《マリーゴールド》", "あいみょん", "爱缪"] }
  );
  assert.equal(autoMarigold.title, "マリーゴールド");
  assert.ok(autoMarigold.queries.some((q) => q.includes("金盏花")));

  const distortion = BK.extractSongInfo(
    { name: "「孤独摇滚」OP+ED中日字幕完整版／結束バンド - ED「Distortion!!」", singer: "百億_光年" },
    { desc: "", tags: ["发现《青春コンプレックス》", "青山吉能", "長谷川育美", "孤独摇滚"] }
  );
  assert.equal(distortion.title, "Distortion!!");
  assert.ok(!distortion.queries[0].includes("青春コンプレックス"));
});

test("LRC.buildKeyword uses extracted query but keeps explicit description fields", () => {
  const ctx = { console };
  ctx.window = ctx;
  const rendererDir = path.join(__dirname, "..", "..", "player", "renderer");
  vm.runInNewContext(fs.readFileSync(path.join(rendererDir, "bili-keyword.js"), "utf8"), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(rendererDir, "lrc.js"), "utf8"), ctx);
  const LRC = ctx.window.LRC;
  assert.equal(
    LRC.buildKeyword({ name: "YOASOBI 怪物 (Monster) Official Music Video", singer: "Ayase-YOASOBI" }, {}),
    "怪物 YOASOBI"
  );
  assert.equal(
    LRC.buildKeyword({ name: "都落ち", singer: "ヨルシカ" }, {}),
    "都落ち ヨルシカ"
  );
  const described = LRC.buildKeyword(
    { name: "【官方MV】某视频", singer: "UP主" },
    { desc: "歌名：晴天\n歌手：周杰伦" }
  );
  assert.equal(described, "晴天 周杰伦");
});
