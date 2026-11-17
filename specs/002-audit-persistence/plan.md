# Implementation Plan: 审计持久化 Sink（002 循环）

<!-- AIGC-WM:AICOMPANYMCP-20261118-PLAN002-001 -->

> **AIGC 标注（第 1 层 · 可见标签）**：本文由 AI 生成，须经人工架构评审后方可进入 `/tasks`。
> **AI-generated content — human architecture review required before `/tasks`.**

**Feature Branch**: `002-audit-persistence`
**Created**: 2026-11-18
**Status**: Draft — SDD Step 3 (`/plan`) 产物，待架构评审
**Spec Input**: `specs/002-audit-persistence/spec.md`（FR-017..FR-022 / AT-014..AT-020，全部 `RED-PENDING`；维护者于 2026-11-18 确认进入批次 2）
**Baseline**: `specs/001-core-mcp-server/plan.md`（决策 P-1..P-5 全部继承，本文不重复）
**Code Anchors**: `src/audit/audit.ts`、`src/core/handlers.ts`、`src/transport/stdio.ts`、`src/main.ts`、`src/errors/codes.ts`、`src/sandbox/scan.ts`、`test/sandbox.ts`（证据见 §2 各决策行）

| 元数据（第 2 层） | 值 |
| --- | --- |
| 生成器 | CodeBuddy |
| 审计追踪 ID | `AICM-SDD-20261118-PLAN002-001` |
| 规范基线 | `github/spec-kit` plan 阶段约定（architecture, decisions, risks） |
| 复核状态 | 待人工复核 |

<!-- AIGC-WM hidden watermark (layer 3): AICOMPANYMCP-20261118-PLAN002-001. Generated content; verify against spec.md and the cited code anchors before relying on any status claim. -->

## 0. 输入与非目标

**输入**：spec 002 的 6 条 FR 与 7 条 AT（全部 `RED-PENDING`）、Clarified Decisions Q1–Q4、001 基线计划（P-1..P-5 继承）与既有代码锚点。

**非目标（继承 spec）**：不做数据库/网络 sink/轮转/检索 API；不改变任何工具响应契约；不引入第三方依赖（含持久化与测试依赖）；本阶段仍不产生任何实现代码。

## 1. 架构分层（AuditSink 依赖注入）

```
Transport Adapters        stdio | Streamable HTTP          （不变；HTTP 经同一 ServerConfig 注入）
        ↓
Protocol Core             handleRequest → dispatch → callTool（响应契约不变，AT-001..AT-013 零回归）
        ↓ 审计调用点（handlers.ts:209 现状）
Audit Construction        createAuditRecord —— 保持纯函数（仅构造，不 I/O）
        ↓ config.auditSink?.append(record)
AuditSink                 [absent] 默认：不落盘（FR-017，v0.1 语义）
                          [present] JsonlFileSink —— 全仓库唯一 fs 写实现（FR-022 豁免点）
                              append(): 永不抛出；失败降级为 stderr 单行诊断（FR-020）
                              create(): 可抛 COMPANY_006；启动校验 fail-fast（FR-021）
Config Assembly           src/audit/sink-config.ts：env 解析 → sink 构造（无 fs import，静态扫描合规）
```

**分层铁律**：fs 访问只存在于 `src/audit/sink-jsonl.ts` 一个文件（FR-022 的唯一豁免点）；核心层与配置层零 fs import；`append` 的「永不抛出」契约使 `callTool` 无需 try/catch 即可保证响应逐字段不变。

## 2. 决策表（沿用 001 的 P 编号序列）

| ID | 决策 | 依据（spec / 代码锚点） |
| --- | --- | --- |
| P-6 | **依赖注入而非全局单例**：`ServerConfig` 增加可选 `auditSink?: AuditSink`；缺省即关闭（FR-017）。不设 MemorySink 类——「默认实现」就是字段缺省，默认路径零新增代码、零开销 | FR-017/AT-014；`handlers.ts:32-39` ServerConfig 现有形状 |
| P-7 | **沙箱豁免为显式文件集合**：`src/sandbox/scan.ts` 在既有 `sandbox/` 目录前缀豁免之外增加 `EXEMPT_FILES = new Set(["audit/sink-jsonl.ts"])`；豁免文件不进入 `scanned` 计数并在 `ScanResult.exempted` 中上报，`sandbox:scan` CLI 与 at006 断言豁免清单恰为该一项。目录前缀豁免（`src/sandbox/`，仅只读 fs）语义不变 | FR-022/AT-020；`scan.ts:52-54` 现有前缀豁免 |
| P-8 | **写策略：同步追加**：`appendFileSync(path, line)` 逐记录写入（O(1) 追加，无 fd 生命周期管理）。`append` 内部以**单一守卫覆盖全部旁路步骤**——记录序列化（`JSON.stringify`，覆盖 spec Edge Case「序列化失败」）、文件追加、stderr 诊断发射（`process.stderr.write` 带回调容错，EPIPE 类错误不触发未处理事件）——任一失败均被吞掉并尽力输出诊断，绝不向调用方抛出（FR-020 旁路降级）；`createJsonlFileSink` 内启动探测（见 P-9 校验清单）失败则抛 `CompanyError("COMPANY_006")`（FR-021 fail-fast） | FR-018/020/021；`stdio.ts:60` stdout 为协议帧、stderr 可用；审计频率 = 每次已批准变更一次，同步写不构成热路径风险 |
| P-9 | **配置面沿用 `AICOMPANY_*` 环境变量**：`AICOMPANY_AUDIT_SINK`（未设=关闭；`jsonl`=启用；其他值=COMPANY_006）与 `AICOMPANY_AUDIT_PATH`（sink=jsonl 时必填）。解析与构造集中在 `src/audit/sink-config.ts`（唯一入口，stdio 与未来 HTTP 装配共用）。启动校验清单：① sink 值未知；② PATH 缺失；③ 目标为目录；④ 父目录不存在；⑤ 探测写失败（`openSync(path, "a")` 探测后立即 `closeSync`）。**不自动创建缺失的父目录**（spec Edge Case，保持确定性）。设备名与非常规文件防护归入 `/tasks`：目标已存在时必须为常规文件（`statSync.isFile()`），拒绝 Windows 保留设备名（`NUL`/`COM1` 等）与 POSIX FIFO——避免「审计行静默丢弃」（R7） | FR-021/AT-019；`stdio.ts:37-52` 现有 env 解析惯例；Windows 下 `accessSync(W_OK)` 不可靠 → 以 append 模式探测代替（规避 R1） |
| P-10 | **错误码 `COMPANY_006` AuditSinkUnavailable**：注册进 `ERROR_CODES`（jsonrpc `-32005`——既有码为 -32000/-32002/-32003/-32004，`-32001` 未使用，`-32005` 为该模式的下一个空闲值）与 `company://error-codes` 资源；`test/at012-errors-pii.test.ts` 的完整码清单断言同步扩充 | FR-021/AT-019；`codes.ts:8-44`；001 plan §4「新增须经 spec 修订」——已由 FR-021 修订授权 |
| P-11 | **测试策略（与 AT-006 套件级零写盘契约共存）**：`node:test` 默认按文件分进程，沙箱拦截仅作用于 `at006` 自身进程——持久化测试在各自分进程内用真实临时目录（`mkdtempSync`）。**at014 反向运行在沙箱下**（安装拦截 + 默认配置 → 证明零写盘）；at015/016/017 用真实 fs 断言落盘内容；at018 将目标替换为目录路径制造调用期写失败（sync append 同步抛错 → 断言响应不变 + stderr）；at019 进程级断言非零退出 + stderr 含 COMPANY_006；at020 在临时副本上注入 fs import 并对副本跑 `scanSrc` 断言 FAIL（缺陷注入自动化）。`package.json` 的 test 清单增补 at014..at020 | FR-017..022 全部 AT；`test/sandbox.ts:9-92`（拦截为进程内 monkey-patch）；`test/at006-sandbox.test.ts:10`（installSandbox 于文件模块加载时调用）；`package.json:21`（显式文件清单） |
| P-12 | **JSONL 行格式**：每记录一行 `JSON.stringify(record) + "\n"`（UTF-8，LF）；键序与 `AuditRecord` 构造序一致（`trace_id`、`timestamp`、`actor`、`action`、`aigc`、`masked_input_digest`）；**不 fsync、不轮转、不校验既有内容**（append-only，spec Non-goals）。stderr 诊断格式：`ai-company-mcp: audit sink write failed: trace_id=<trace_id>: <reason>`（单行） | FR-018/019/AT-015..017；`audit.ts:34-44` 记录构造序 |

## 3. 数据设计

### 3.1 AuditSink 接口（新增，`src/audit/audit.ts`）

```ts
export interface AuditSink {
  append(record: AuditRecord): void; // 永不抛出（FR-020）
}
```

`createAuditRecord` 保持纯构造函数，签名与输出形状完全不变（AT-008 语义零回归）；落盘内容 = 该函数返回的对象原样序列化，天然满足 FR-019（掩码摘要前置发生在 `handlers.ts:206` 的 `maskPii`，早于 sink 分发）。

### 3.2 COMPANY_006（新增，`src/errors/codes.ts`）

`AuditSinkUnavailable`：sink 配置非法或初始化失败。触发点仅两处：`sink-config.ts` 启动校验（P-9 清单五项）。jsonrpc 映射 `-32005`（启动路径不走 JSON-RPC，注册仅为错误码契约完整性，`company://error-codes` 单一对外口径）。

## 4. 关键机制

| 机制 | 设计 | 对应 |
| --- | --- | --- |
| 旁路分发 | `callTool` 审计构造后 `config.auditSink?.append(audit)` 一行；`append` 永不抛出 ⇒ 响应结构逐字段与关闭时一致；进程与协议流不受影响 | FR-020, AT-018 |
| 启动校验 | P-9 五项清单全部在 `createJsonlFileSink`/`sink-config.ts` 内完成；任一失败抛 COMPANY_006 → `main.ts` 现有 catch → stderr 单行 + `process.exitCode = 1`，不进入服务循环 | FR-021, AT-019 |
| stderr 诊断 | 仅两种来源：写失败降级（P-12 格式）与启动失败（main.ts 打印 `CompanyError(COMPANY_006)`）。其余路径零 stderr 输出（不污染宿主诊断流） | FR-020/021 |
| 沙箱修订 | 静态层：EXEMPT_FILES 恰一项且上报（P-7）；运行时层：`test/sandbox.ts` 拦截清单不变——默认路径进程（含 at014）证明零写盘，持久化测试进程不安装沙箱。反向验证：临时副本注入 fs import → scanSrc FAIL；豁免清单漂移（重命名文件）→ at006/sandbox:scan FAIL | FR-022, AT-020, SC-005 |
| 隐私前置 | 掩码发生在审计构造之前（既有链路 `maskPii → createAuditRecord`），sink 只接收成品记录——落盘 PII 泄漏面为零，无需 sink 内二次掩码 | FR-019, AT-017 |

## 5. 配置面

| 环境变量 | 取值 | 语义 |
| --- | --- | --- |
| `AICOMPANY_AUDIT_SINK` | （未设） | 关闭——v0.1 语义（FR-017） |
| | `jsonl` | 启用 JSONL 文件 sink |
| | 其他任何值 | COMPANY_006 启动失败（拼写错误必须 fail-fast，绝不静默回退） |
| `AICOMPANY_AUDIT_PATH` | 绝对或相对路径 | sink=jsonl 时必填；相对路径相对进程 cwd 解析 |

`.vscode/mcp.json` 示例增补（任务阶段落地，注释说明按需取消注释）：

```json
"env": { "AICOMPANY_PROFILE": "micro", "AICOMPANY_READ_ONLY": "true" }
```

默认注册**不带** sink 变量（默认关闭）；启用示例另列 `AICOMPANY_AUDIT_SINK=jsonl` + `AICOMPANY_AUDIT_PATH` 指向工作区外路径的注释块。HTTP 传输无需新增配置——sink 随 `ServerConfig` 注入，传输无关。

## 6. 测试层映射（AT → 测试文件 → 层）

| AT | 测试文件（新增） | 层 | 沙箱交互 |
| --- | --- | --- | --- |
| AT-014 | `test/at014-sink-disabled.test.ts` | 进程级（默认配置全链路） | 安装拦截，证明零写盘 |
| AT-015 | `test/at015-jsonl-single.test.ts` | 进程级 + 真实临时文件 | 不安装沙箱 |
| AT-016 | `test/at016-jsonl-append.test.ts` | 同上（多次调用追加） | 同上 |
| AT-017 | `test/at017-pii-digest.test.ts` | 同上（含 PII 输入） | 同上 |
| AT-018 | `test/at018-write-failure.test.ts` | 进程级（目录目标 → sync 写失败） | 断言 stderr 单行 + 响应不变 |
| AT-019 | `test/at019-invalid-config.test.ts` | 进程级（子进程拉起 `dist/src/main.js` 验非零退出）——**注意**：at019 自身需要 spawn，故不安装沙箱；被测进程是真实启动 | 不安装沙箱 |
| AT-020 | `test/at020-sandbox-exemption.test.ts` | 静态扫描 + 临时副本缺陷注入 | `scanSrc` 参数化于临时根目录 |

修改：`test/at006-sandbox.test.ts` 增补「豁免清单恰为 `audit/sink-jsonl.ts` 一项」断言；`test/at012-errors-pii.test.ts` 增补 COMPANY_006；`package.json` test 清单增补七个文件。

## 7. 变更文件清单

| 文件 | 变更 | 内容 |
| --- | --- | --- |
| `src/audit/audit.ts` | MODIFY | `AuditSink` 接口（P-6） |
| `src/audit/sink-jsonl.ts` | NEW | 唯一 fs 写实现：create（fail-fast）+ append（永不抛出 + stderr 诊断）（P-8/P-12） |
| `src/audit/sink-config.ts` | NEW | env 解析与 sink 装配（无 fs import）（P-9） |
| `src/core/handlers.ts` | MODIFY | ServerConfig 增 `auditSink?`；审计调用点一行分发（P-6） |
| `src/transport/stdio.ts` | MODIFY | `createDefaultConfig` 接线 sink 装配（P-9） |
| `src/main.ts` | MODIFY | 启动失败 stderr 输出确定性化（含错误码字面量）（P-10） |
| `src/errors/codes.ts` | MODIFY | COMPANY_006 注册（P-10） |
| `src/sandbox/scan.ts` | MODIFY | EXEMPT_FILES + `ScanResult.exempted` 上报（P-7） |
| `src/sandbox/cli.ts` | MODIFY | 打印豁免清单（P-7） |
| `test/at014..at020-*.test.ts` | NEW ×7 | §6 映射 |
| `test/at006-sandbox.test.ts` / `test/at012-errors-pii.test.ts` | MODIFY | 豁免断言 / COMPANY_006 |
| `test/helpers.ts` | REVIEW | `makeTestConfig` 构造 `ServerConfig`；`auditSink?` 为可选字段故非强制，at015..017 若复用需扩展覆盖项（`/tasks` 显式决定） |
| `package.json` | MODIFY | test 清单 + version 0.1.1（批次 5） |
| `.vscode/mcp.json` | MODIFY | sink 启用注释示例（§5） |

## 8. 风险登记

| ID | 风险 | 缓解 |
| --- | --- | --- |
| R1 | Windows `accessSync(W_OK)` 不可靠，启动校验假阴/假阳 | 以 `openSync(path, "a")` 探测写代替权限位检查（P-9）；三平台 CI 矩阵背书 |
| R2 | 持久化测试与套件级零写盘契约的表面冲突 | `node:test` 按文件分进程的既有事实（P-11）；at014 在沙箱下反向证明默认路径零写盘；任务阶段以红灯测试固化该边界 |
| R3 | 进程崩溃时行缓冲丢失 / 半行写入 | 单次 `appendFileSync` 原子性随 OS；不 fsync 属明确非目标（spec Non-goals），plan 显式声明「尽力而为的进程级持久化」 |
| R4 | 豁免白名单漂移（文件重命名/移动后静默失效） | 豁免清单上报 + at006 恰一项断言 + sandbox:scan CLI 输出；at020 缺陷注入自动化 |
| R5 | `trace_id` 跨重启重号（序号归零） | 明确非目标（单进程唯一性，spec Edge Case）；JSONL 行内含时间戳，消费方可按行区分 |
| R6 | spec 校验器（`company_spec_validate`）与门禁规则漂移（门禁新增 FR 去重/状态列相位，校验器未同步） | 记录为已知差异：FR-012 只承诺五强制章节/孤立 FR/重复 AT 三类结果，不承诺门禁全量语义；不在 002 扩权 |
| R7 | 特殊路径目标：Windows 保留设备名（`NUL`/`COM1` 等）可使 append 探测静默成功（审计行被静默丢弃）或阻塞；POSIX FIFO 的 append-open 会阻塞——均属 FR-021 未列的「静默丢审计」隐患 | P-9 校验清单扩展：目标已存在时必须为常规文件（`statSync.isFile()`）+ 保留设备名拒绝清单；`/tasks` 固化并纳入 at019 断言 |

## 9. Definition of Done — SDD Step 3

- [x] 全部架构决策有 spec 落点（P-6..P-12 → FR-017..022）与代码锚点证据。
- [x] 沙箱修订路径受控：唯一豁免点 + 上报 + 反向验证方案（FR-022/AT-020/SC-005）。
- [x] 响应契约零变更路径论证成立（`append` 永不抛出 ⇒ 旁路）。
- [x] 配置面、错误码、stderr 通道全部钉死为可机械断言的口径。
- [x] 风险登记六项含缓解；非目标继承 spec。
- [x] AIGC 三层标注与审计追踪 ID 就位；本阶段不产生实现代码。
- [ ] **架构评审签字**（由项目维护者完成，AI 不得代签）。

**下一步**：架构评审通过 → `/tasks`（批次 3：T-001..T-0NN 覆盖 AT-014..AT-020 恰一次 + 追溯矩阵）→ `/implement` 红灯先行（批次 4）→ `/converge` 记 0.1.1（批次 5）。
