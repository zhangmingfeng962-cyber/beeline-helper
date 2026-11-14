const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable x.y.z package version.');
const repo='https://github.com/zhangmingfeng962-cyber/beeline-helper';
const download='https://raw.githubusercontent.com/zhangmingfeng962-cyber/beeline-helper/main/dist/beeline-helper.user.js';
const header=`// ==UserScript==
// @name         芯位蜜线助手：看课与AI答题
// @namespace    beeline-course-helper
// @version      ${version}
// @description  静音续播未完成视频、跳过文件；当前作业AI答题、回读检查及自动提交。
// @author       zhangmingfeng962-cyber
// @license      MIT
// @homepageURL  ${repo}
// @supportURL   ${repo}/issues
// @updateURL    ${download}
// @downloadURL  ${download}
// @match        https://beeline-ai.com/*
// @match        https://*.beeline-ai.com/*
// @run-at       document-start
// @sandbox      JavaScript
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @connect      api.deepseek.com
// @noframes
// ==/UserScript==

// Copyright (c) 2026 zhangmingfeng962-cyber
// SPDX-License-Identifier: MIT

(() => {
  'use strict';
`;
const files=['00-core.js','10-video.js','20-answer.js','30-ui.js','90-bootstrap.js'];
let body=files.map(file=>fs.readFileSync(path.join(root,'src',file),'utf8').replace(/\r\n/g,'\n').trimEnd()).join('\n\n');
if (body.split('__BEELINE_VERSION__').length !== 2) throw new Error('Expected exactly one version placeholder.');
body=body.replace('__BEELINE_VERSION__',version);
const generated=header+body+'\n})();\n';
const target=path.join(root,'dist/beeline-helper.user.js');
if (process.argv.includes('--check')) {
  if (!fs.existsSync(target) || fs.readFileSync(target,'utf8') !== generated) throw new Error('Distribution is outdated. Run npm run build and commit dist/.');
  console.log(`v${version}: distribution matches source.`);
} else {
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,generated);
  console.log(`Built dist/beeline-helper.user.js v${version}.`);
}
