/*
 * tools/evolve/freelab/daily_run.js · 活体池每日链路（定时任务入口）
 * =====================================================================
 * 串起 5 步，供 WorkBuddy 每日自动化 / 手动执行：
 *   1. 增量更新行情分片到最新交易日（update_live_bars.js，腾讯接口，低并发+重试）
 *   2. 活体池 scan（最近7个交易日，覆盖周末/关机间隔）→ settle → status → daily
 *   3. 生成 freelab_report.js（读 v2.4.0 全量验证产物，不污染生产文件）
 *   4. 构建 dist 站点（build_site.py）
 *   发布由自动化 agent 调站点发布工具完成（本脚本不负责联网发布）。
 *
 * 用法：node tools/evolve/freelab/daily_run.js [--skip-update]
 *   --skip-update  跳过行情更新（数据已是最新时用，加快重跑）
 */
'use strict';
var fs = require('fs');
var path = require('path');
var cp = require('child_process');

// daily_run.js 位于 <ROOT>/tools/evolve/freelab/，上溯三层即项目根目录
var ROOT = path.dirname(path.dirname(path.dirname(__dirname)));
var LAB = path.join(ROOT, 'learn', 'evolve', 'freelab');
var SKIP = process.argv.indexOf('--skip-update') >= 0;
var VERIFIED = path.join(LAB, 'verified_v24_all.json');

function run(label, cmd, env) {
  console.log('\n===== ' + label + ' =====');
  var e = Object.assign({}, process.env, env || {});
  try {
    cp.execFileSync(cmd[0], cmd.slice(1), { cwd: ROOT, env: e, stdio: 'inherit', timeout: 20 * 60 * 1000 });
    return true;
  } catch (err) {
    console.error('[' + label + '] 失败：' + (err.message || err));
    return false;
  }
}
function main() {
  var t0 = Date.now();
  var node = process.execPath;
  if (!SKIP) {
    if (!run('1/5 行情增量更新', [node, 'tools/update_live_bars.js'])) {
      console.error('[daily] 行情更新失败，后续 scan 仍用旧数据继续（不中断）');
    }
  } else console.log('\n===== 1/5 行情更新：跳过 =====');

  if (!run('2/5 活体池 scan+settle+status+daily',
    [node, 'tools/evolve/freelab/live_pool.js', '--scan', '--scan-days', '7',
      '--settle', '--status', '--daily'])) {
    console.error('[daily] 活体池步骤失败');
  }
  // 强势规律挖掘：从最强势票反推信号日已知特征的富集档位，供页面优先展示 + 下一轮 LLM 搜索线索
  if (!run('3/5 强势规律因子挖掘', [node, 'tools/evolve/freelab/strength_mine.js'])) {
    console.error('[daily] 强势规律挖掘失败（不影响其余步骤）');
  }
  var vh = fs.existsSync(VERIFIED) ? path.relative(ROOT, VERIFIED) : 'learn/evolve/freelab/verified_horizons.json';
  if (!run('4/5 生成报告', [node, 'tools/evolve/freelab/report.js'],
    { FREELAB_VERIFIED_H: vh })) {
    console.error('[daily] 报告生成失败');
  }
  if (!run('5/5 构建站点', ['python', 'tools/build_site.py'])) {
    console.error('[daily] 站点构建失败');
  }
  console.log('\n[daily] 全链路完成，耗时 ' + ((Date.now() - t0) / 60000).toFixed(1) + ' 分钟');
  console.log('[daily] 下一步：发布 dist 目录到线上站点（由自动化 agent 执行）');
}
main();
