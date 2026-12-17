const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const sandbox = { window: {}, console };
vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, "..", "..", "player", "renderer", "lrc.js"), "utf8"),
  sandbox
);
const LRC = sandbox.window.LRC;

test("normalizeWordLines keeps only timed lines and rebuilds text from words", () => {
  const raw = [
    {
      t: 3000,
      end: 4200,
      text: "ignored text",
      words: [
        { text: "Hello ", t: 3000, end: 3500 },
        { text: "world", t: 3500, end: 4200 },
      ],
    },
    { t: 1000, end: 2000, words: [] },
    { t: 500, end: 900, text: "plain", words: [{ text: "plain", t: 500, end: 900 }] },
  ];
  const lines = LRC.normalizeWordLines(raw);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].t, 500);
  assert.equal(lines[1].t, 3000);
  assert.equal(lines[1].text, "Hello world");
  assert.equal(lines[1].words.length, 2);
  assert.equal(raw[0].text, "ignored text");
});

test("normalizeWordLines ignores malformed input", () => {
  assert.deepEqual(Array.from(LRC.normalizeWordLines(null)), []);
  assert.deepEqual(Array.from(LRC.normalizeWordLines({})), []);
  assert.deepEqual(Array.from(LRC.normalizeWordLines([{ t: 0, words: [{ text: "" }] }])), []);
});

test("wordPlayedCount follows word start times", () => {
  const words = [
    { t: 1000, end: 1300 },
    { t: 1300, end: 1500 },
    { t: 2000, end: 2300 },
  ];
  assert.equal(LRC.wordPlayedCount(words, 999), 0);
  assert.equal(LRC.wordPlayedCount(words, 1000), 1);
  assert.equal(LRC.wordPlayedCount(words, 1299), 1);
  assert.equal(LRC.wordPlayedCount(words, 1300), 2);
  assert.equal(LRC.wordPlayedCount(words, 5000), 3);
});

test("ordinary LRC parsing still strips enhanced timestamps", () => {
  const lines = LRC.parseLrc("[00:01.00]<00:00.50>Hello <00:01.50>world");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].t, 1000);
  assert.equal(lines[0].text, "Hello world");
});

test("locate finds the last line not after the current time", () => {
  const lines = [{ t: 0 }, { t: 1000 }, { t: 3000 }];
  assert.equal(LRC.locate(lines, -1), -1);
  assert.equal(LRC.locate(lines, 0), 0);
  assert.equal(LRC.locate(lines, 2999), 1);
  assert.equal(LRC.locate(lines, 3000), 2);
});

test("cleanKeyword keeps a space where quotes or brackets are removed", () => {
  assert.equal(LRC.cleanKeyword("「Rumors」Jake"), "Rumors Jake");
  assert.equal(LRC.cleanKeyword("『晴天』Jay"), "晴天 Jay");
  assert.equal(LRC.cleanKeyword("“Rumors”Jake"), "Rumors Jake");
  assert.equal(LRC.cleanKeyword("《Rumors》Jake"), "Rumors Jake");
  assert.equal(LRC.cleanKeyword("Rumors (Live) Jake"), "Rumors Jake");
});
