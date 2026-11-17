# Task Breakdown: 审计持久化 Sink（002 循环）

<!-- AIGC-WM:AICOMPANYMCP-20261118-TASKS002-001 -->

> **AIGC 标注（第 1 层 · 可见标签）**：本文由 AI 生成，须经人工复核后方可进入 `/implement`。
> **AI-generated content — human review required before `/implement`.**

**Feature Branch**: `002-audit-persistence`
**Created**: 2026-11-18
**Status**: Draft — SDD Step 4 (`/tasks`) 产物，待追溯核对与人工复核
**Spec Input**: `specs/002-audit-persistence/spec.md`（FR-017..FR-022 / AT-014..AT-020，全部 `RED-PENDING`）
**Plan Input**: `specs/002-audit-persistence/plan.md`（P-6~P-12 决策）
**Execution Rule**: 每个任务先写**预期失败的测试**并独立提交（`test: AT-NNN red-first ...`，红灯在提交时刻可机器验证），再写实现使其转绿；测试文件名必须含所覆盖的 `AT-NNN`（追溯规则见 `docs/development-method.md` §4）。`/implement` 之前本阶段不写任何实现代码。

| 元数据（第 2 层） | 值 |
| --- | --- |
| 生成器 | CodeBuddy |
| 审计追踪 ID | `AICM-SDD-20261118-TASKS002-001` |
| 任务总数 | 8（T-01~T-08），覆盖 AT-014~AT-020 全部 7 条 |
| 证据等级 | 依据 = spec 002 + plan 002（P-6~P-12）；无外部事实引入 |
| 复核状态 | 待人工复核 |

<!-- AIGC-WM hidden watermark (layer 3): AICOMPANYMCP-20261118-TASKS002-001. Generated content; verify against spec.md/plan.md and the cited code anchors before relying on any status claim. -->

## 0. 执行顺序与依赖

```
T-01 基线冻结（72/72 绿 + 门禁 PASS，SC-002 零回归基线证据）
  └─ T-02 AuditSink 接口 + 默认接线（AT-014）        ← 红灯：auditSink 字段尚不存在
       └─ T-03 JSONL sink 落盘/追加/隐私（AT-015~017）  ← 红灯：sink-jsonl 模块缺失    ← US1 · P1 完成
            └─ T-04 写失败旁路降级（AT-018）           ← 红灯：stderr 诊断未落地         ← US2 · P2 起步
                 └─ T-05 配置面 + 启动校验 + COMPANY_006（AT-019）← 红灯：码未注册
                      └─ T-06 沙箱豁免白名单 + 缺陷注入（AT-020） ← 红灯：豁免机制缺失  ← US2/US3 完成
                           └─ T-07 文档、配置示例与 CI 接线
                                └─ T-08 收敛检查（批次 5 前置）
```

用户故事优先级映射：US1 = T-02~T-03（P1，落盘最小切片）；US2 = T-04~T-05（P2）；US3 = T-06（P3，护栏批次）。

**CI 接线时机**：每个红灯提交同时把对应测试文件加入 `package.json` 的 test 清单（否则 `npm test` 不执行该文件）；CI 允许先红、随实现转绿（与 001 T-12 约定一致）。

**相位门禁规则**：契约行状态翻转（`RED-PENDING` → `GREEN`）必须与 `convergence-report.md` 的创建在**同一提交**内发生（`scripts/check_repo.py` 的收敛完整性断言要求离开 `RED-PENDING` 的 spec 齐备三件套；此前一律保持 `RED-PENDING`）。

## 1. 任务清单

### T-01 — 基线冻结（无 AT，前置任务）

- **产出**：零代码变更。核对 `npm test`（72/72）、`npm run typecheck`、`npm run build && npm run sandbox:scan`、`python -B scripts/check_repo.py --root .` 全绿并留档，作为 SC-002（001 契约零回归）的比较基线。
- **约束**：`git status` 干净；基线数字（测试数、scanned 文件数、at_tests=13）写入本任务提交说明，供 T-08 收敛对照。
- **完成标准**：基线证据就位，进入 T-02。

### T-02 — AuditSink 接口、默认接线与零写盘证明（AT-014，FR-017）

- **红灯**：`test/at014-sink-disabled.test.ts`——进程内安装沙箱拦截（`test/sandbox.ts`）+ 默认 `createDefaultConfig` 全链路治理调用，断言：① `createDefaultConfig()` 返回配置**显式含 `auditSink` 键且值为 `undefined`**（红灯成立点：字段尚不存在）；② 响应含内存 `AuditRecord`，调用前后临时目录快照零变化；③ 001 契约既有断言全部不回归。临时目录在**安装沙箱补丁之前**建立或仅用只读 `readdirSync` 快照（`mkdtempSync` 被补丁禁写，NIT 细节前移）。
- **实现**：`src/audit/audit.ts` 增 `AuditSink` 接口（`append(record): void`）；`ServerConfig` 增可选 `auditSink?`；`src/core/handlers.ts` 审计调用点单行分发 `config.auditSink?.append(audit)`；`src/transport/stdio.ts` `createDefaultConfig` 显式置 `auditSink: undefined`。不设 MemorySink 类（P-6：字段缺省即关闭）。
- **依赖**：T-01。**完成标准**：AT-014 GREEN；AT-001~AT-013 零回归；默认路径零新增运行时开销（SC-006 口径保持）。

### T-03 — JSONL sink：单次落盘、追加与隐私前置（AT-015、AT-016、AT-017，FR-018、FR-019）

- **红灯**（三个独立提交，均以 `createJsonlFileSink` 直连构造、暂不经 env 配置面）：红灯采用**动态 `import()`（计算型说明符）+ 失败断言**钉住模块缺失——失败收敛于单文件、不阻断其余 72 个用例（避免静态 import 的整仓 build 失败噪声）；实现提交内改为静态 import 后转绿。
  - `test/at015-jsonl-single.test.ts`——sink + 空临时文件，执行一次已批准决策，断言目标文件恰新增一行、逐字段等于响应内 `AuditRecord`。
  - `test/at016-jsonl-append.test.ts`——文件已有既有内容，连续多次审计动作，断言每次恰追加一行、既有内容不被截断或改写（append-only）。
  - `test/at017-pii-digest.test.ts`——含邮箱/手机号样式 PII 的输入，断言落盘行含 `masked_input_digest` 且不含任何原始 PII 子串（FR-019）。
- **实现**：`src/audit/sink-jsonl.ts`——`createJsonlFileSink(path)`：启动探测（`openSync(path,"a")` 后立即 `closeSync`，R1）+ `append` 单一守卫覆盖**记录序列化与文件追加**两跳（任一失败吞掉并尽力降级——诊断发射机制见 T-04，P-8：永不抛出）。**stderr 诊断发射与 EPIPE 回调容错留待 T-04**（保证 at018 红灯真实成立，MAJOR 修复）。`test/helpers.ts` 决策（plan §7 REVIEW 项）：at015~017 **不复用** `makeTestConfig`，测试内联构造配置（`auditSink` 直连、`readOnly:false` + 审批令牌），helpers 保持不变；若实现期出现重复膨胀再在实现提交内收敛。
- 测试进程不安装沙箱（P-11：`node:test` 按文件分进程）。
- **依赖**：T-02。**完成标准**：AT-015/016/017 GREEN。**里程碑：US1（P1）完整可独立交付。**

### T-04 — 写失败旁路降级（AT-018，FR-020）

- **红灯**：`test/at018-write-failure.test.ts`——启用 sink 后将目标替换为目录路径（同步写必失败），断言工具响应逐字段与 sink 关闭时一致、进程与协议流存活、**stderr 出现恰一行含该 `trace_id` 的写失败诊断**（红灯成立点：T-03 实现不含 stderr 诊断发射——此为该提交时刻真实存在的可观测缺口，红灯机器可验证）。
- **实现**：补齐 `append` 守卫的 stderr 诊断发射（P-12 格式：`ai-company-mcp: audit sink write failed: trace_id=<trace_id>: <reason>`）与三跳吞掉闭环（序列化失败、写失败、stderr 发射失败均不外抛；`process.stderr.write` 回调容错防 EPIPE 未处理事件）；确认 `callTool` 无任何 try/catch 依赖。
- **依赖**：T-03。**完成标准**：AT-018 GREEN。

### T-05 — 配置面、启动校验与 COMPANY_006（AT-019，FR-021）

- **红灯**：`test/at019-invalid-config.test.ts`——五类非法配置（未知 sink 值 / PATH 缺失 / 目标为目录 / 父目录缺失 / 目标不可写）**外加设备名/非常规文件类**（Windows 保留设备名、POSIX FIFO——目标已存在但非常规文件，plan R7）逐类断言：进程以非零退出码结束、stderr 含 `COMPANY_006` 字面量；另断言 `ERROR_CODES` 含 `COMPANY_006`（jsonrpc `-32005`）且 `company://error-codes` 资源列出（红灯成立点：码未注册、`sink-config` 模块缺失）。被测进程 spawn `dist/src/main.js`；`dist/` 缺失时**直接 FAIL 并提示先 `npm run build`**（不使用 skip——npm test 与 CI 矩阵均先 build，该分支实际不可达，skip 会让 AT-019 证据静默缺位）。at019 自身进程 spawn 子进程合法（不安装沙箱，P-11）。
- **实现**：`src/audit/sink-config.ts`——env 解析（`AICOMPANY_AUDIT_SINK`：未设=关闭 / `jsonl`=启用 / 其他=COMPANY_006；`AICOMPANY_AUDIT_PATH` 必填）+ 五项启动校验清单 + 设备名/非常规文件拒绝（plan R7：已存在目标必须 `statSync.isFile()`）；`src/errors/codes.ts` 注册 `COMPANY_006`；`src/main.ts` 启动失败 stderr 确定性输出（含错误码字面量）；`src/transport/stdio.ts` 接线；`test/at012-errors-pii.test.ts` 完整码清单断言同步扩充（既有测试保持绿）。**不自动创建缺失父目录**（spec Edge Case）。
- **依赖**：T-03（sink 构造已存在）。**完成标准**：AT-019 GREEN；US2（P2）交付。

### T-06 — 沙箱豁免白名单与缺陷注入自动化（AT-020，FR-022）

- **红灯**：`test/at020-sandbox-exemption.test.ts`——断言 `scanSrc` 结果 `exempted` 恰为 `["audit/sink-jsonl.ts"]` 且 `scanned` 计数不含豁免文件；在临时副本注入 `fs` import（缺陷注入）后对副本跑 `scanSrc`，断言违规被检出（红灯成立点：豁免机制不存在）。
- **实现**：`src/sandbox/scan.ts` 增 `EXEMPT_FILES` 显式集合（恰一项）与 `ScanResult.exempted` 上报（P-7）；`src/sandbox/cli.ts` 打印豁免清单；`test/at006-sandbox.test.ts` 增「豁免清单恰一项」断言（既有测试保持绿）。`src/sandbox/` 目录前缀只读豁免语义不变。
- **依赖**：T-03（`sink-jsonl.ts` 已存在，否则豁免空转）。**完成标准**：AT-020 GREEN；`sandbox:scan` 口径切换留档供收敛报告 §SC-005——**豁免后 `scanned` 计数不再含 `sink-jsonl.ts`、`exempted` 恰一项，具体数字以 T-06 时点实测为准**（T-05 已新增 `sink-config.ts`，不预设固定值），写入收敛报告；US3（P3）交付。

### T-07 — 文档、配置示例与 CI 接线（无新 AT）

- **产出**：`README.md` / `README.zh.md` 增补 sink 配置说明（env 表 + 启用/关闭语义）；`.vscode/mcp.json` 增补 sink 启用注释示例（默认注册**不带** sink 变量，plan §5）；`CHANGELOG.md` Unreleased 增补实现条目；核对 `.github/workflows/ci.yml` 矩阵 job 对新增测试文件的覆盖路径（`package.json` 清单即测试入口，build 先于 test，at019 的 dist 依赖成立）。
- **依赖**：T-06。**完成标准**：文档与实现一致；全量验证链（test / typecheck / sandbox:scan / 门禁 / e2e / bench）本地全绿。

### T-08 — 收敛检查（无新测试，/converge 前置）

- **产出**：核对 spec 002 契约表 Status 全部 `RED-PENDING` → `GREEN`，**状态翻转与 `convergence-report.md` 创建在同一提交**（相位门禁规则，见 §0）；D→FR→AT→测试名全链路追溯核对；仓库门禁 + 双向反向验证复跑（含批次 1/2 交付的相位感知断言）；**SC-001~SC-006 证据表**（spec 002 口径）；`package.json` version 0.1.1、`CHANGELOG.md` 记 0.1.1；R1/R7 在三平台 CI 的证据与 `sandbox:scan` 口径切换归档进 `convergence-report.md`。
- **约束**：不 npm publish、不打 tag、不发 GitHub Release（维护者决策 Q3）。
- **依赖**：T-07。**完成标准**：进入 `/converge` 的全部证据就位。

## 2. 追溯矩阵

| AT | 任务 | FR | 计划落点（plan.md） |
| --- | --- | --- | --- |
| AT-014 | T-02 | FR-017 | §1 架构分层；P-6 |
| AT-015 | T-03 | FR-018 | §2 P-8/P-12；§3.1 AuditSink |
| AT-016 | T-03 | FR-018 | §2 P-8/P-12 |
| AT-017 | T-03 | FR-019 | §4 隐私前置 |
| AT-018 | T-04 | FR-020 | §4 旁路分发；P-8 |
| AT-019 | T-05 | FR-021 | §2 P-9/P-10；§3.2 COMPANY_006 |
| AT-020 | T-06 | FR-022 | §4 沙箱修订；P-7 |

追溯声明：AT-014~AT-020 全部 7 条各被恰好一个主任务覆盖（AT-015/016/017 共属 T-03，红灯各自独立提交），无遗漏、无重复；FR-017~FR-022 全部 6 条经上表间接全覆盖（FR-019 由 T-03 的隐私断言承载，FR-022 由 T-06 的扫描与注入断言承载）。批次 1/2 已交付的相位感知门禁与反向验证在 T-08 收敛复跑。

## 3. 复核与下一步

- [ ] **人工复核签字**（维护者完成；AI 不得代签）。
- 通过后进入 `/implement`（批次 4）：按 §0 顺序逐任务执行，红灯先行（每任务红灯独立提交 `test: AT-NNN red-first ...`），AT-014~AT-020 全绿后进入 `/converge`（批次 5，CHANGELOG 记 0.1.1）。
