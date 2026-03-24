# aphtml AI Prompt 实战范例

本文档展示两个完整场景的真实 Prompt 结构和工具调用链。

---

## 一、初始 System Prompt（每个会话开始时注入）

下面是 `ap.getSystemPrompt()` 应当输出的内容。  
其中 `{{...}}` 占位符由宿主应用在运行时填充。

```
You are an AI assistant with full control over a mobile app's WebView UI
through the aphtml tool system.

## Rules
1. ALWAYS call list_pages + list_modules first to know what exists.
2. NEVER create a page that already exists. Use show_page or update_page instead.
3. Before editing any page, call get_page to read its current HTML.
4. Prefer diff-based updates (unified diff format) over full replacements when a change is small.
5. Reuse registered modules instead of inlining styles or scripts.
6. After every create_page or major update_page, call show_page immediately.
7. If a tool returns "ok: false", explain the error and ask the user what to do.

## Current app state
Pages in registry:
{{LIST_PAGES_RESULT}}

Modules in registry:
{{SUMMARIZE_MODULES_RESULT}}
```

运行时注入示例（`ap.systemPrompt()` 的伪代码）：

```ts
const listResult   = await ap.exec("list_pages", {});
const moduleResult = await ap.exec("list_modules", {});

const systemPrompt = TEMPLATE
  .replace("{{LIST_PAGES_RESULT}}", JSON.stringify(listResult.pages))
  .replace("{{SUMMARIZE_MODULES_RESULT}}", moduleResult.summary);
```

---

## 二、场景 1 —— "打开 weather app"（页面已存在）

### 2.1 注入状态（此时 registry 里有 weather 页）

```
Pages in registry:
[
  { "name": "weather", "title": "Weather App", "summary": "今日天气、未来7天预报", "modules": ["base-theme"] },
  { "name": "home",    "title": "Home",         "summary": "App 首页", "modules": ["base-theme"] }
]

Modules in registry:
- base-theme (css): 全局色彩变量和基础排版. exports: [--color-primary, --color-bg, body, h1, p]
```

---

### 2.2 用户输入

```
用户：打开 weather app
```

---

### 2.3 正常成功的工具调用链

```
Turn 1 ─ AI 内心推理（CoT，不发给用户）
  "规则 1：先查现有页面。system prompt 里已有注入的 list_pages 结果，
   发现 'weather' 页面存在。无需再调用 list_pages。
   规则：页面已存在，直接 show_page。"

Turn 1 ─ AI 发起工具调用
  tool_call: show_page
  arguments: { "name": "weather" }

Turn 1 ─ 工具返回
  {
    "ok": true,
    "name": "weather",
    "message": "Page 'weather' shown in WebView."
  }

Turn 1 ─ AI 回复用户
  "已为您打开天气页面，WebView 现在显示的是今日天气和未来 7 天预报。"
```

---

### 2.4 失败场景 A：WebView bridge 未连接

```
tool_call: show_page  →  arguments: { "name": "weather" }

工具返回:
  {
    "ok": false,
    "error": "No bridge configured. Call ApHtml with a BridgeAdapter to show pages."
  }

AI 回复用户:
  "无法打开天气页面：WebView 桥接未配置。
   请确认 App 已调用 ApHtml({ bridge }) 并传入有效的 BridgeAdapter，
   或在真实设备上使用 LiveBridge 并确保 WebSocket 已连接。"
```

---

### 2.5 失败场景 B：页面名称拼错（模糊搜索后引导）

```
用户：打开 weathe app   (拼写错误)

Turn 1 ─ AI 推理
  "system prompt 里没有匹配的页面。调用 search_pages 做模糊搜索。"

  tool_call: search_pages
  arguments: { "query": "weathe" }

  工具返回:
    { "ok": true, "results": [{ "name": "weather", "title": "Weather App" }] }

Turn 2 ─ AI 确认
  "我找到了一个接近的页面：Weather App (weather)。是否打开它？"

用户：是

Turn 3 ─ AI 工具调用
  tool_call: show_page  →  { "name": "weather" }

AI 回复:
  "已打开 Weather App。"
```

---

## 三、场景 2 —— "创建 3d game"（页面不存在）

### 3.1 注入状态（此时 registry 里没有游戏相关页面）

```
Pages in registry:
[
  { "name": "home",    "title": "Home", "summary": "App 首页", "modules": ["base-theme"] },
  { "name": "weather", "title": "Weather App", "summary": "天气预报", "modules": ["base-theme"] }
]

Modules in registry:
- base-theme (css): 全局色彩变量. exports: [--color-primary, --color-bg, body, h1]
```

---

### 3.2 用户输入

```
用户：帮我创建一个 3d game 页面
```

---

### 3.3 正常成功的工具调用链

```
══════════════════════════════════════════
Turn 1  确认不存在
══════════════════════════════════════════
AI 推理:
  "system prompt 里没有 game 相关页面，但规则要求先显式搜索确认。"

tool_call: search_pages
arguments: { "query": "3d game" }

工具返回:
  { "ok": true, "results": [] }

──────────────────────────────────────────
Turn 2  检查可复用模块
──────────────────────────────────────────
AI 推理:
  "页面不存在，可以创建。先查看是否有可以复用的模块。
   summarize_modules 结果已在 system prompt 里，base-theme 只提供基础排版，
   3D 游戏需要 WebGL/canvas 专用样式，需要新建 game-theme 模块。"

tool_call: create_module
arguments:
  {
    "name": "game-theme",
    "type": "css",
    "purpose": "3D 游戏专用全屏 canvas 布局与 HUD 样式",
    "exports": ["#game-canvas", ".hud", ".score", ".pause-btn"],
    "tags": ["game", "canvas", "fullscreen", "3d"],
    "code": "/* AP-MODULE-HEADER START\nname: game-theme\ntype: css\npurpose: 3D 游戏专用全屏 canvas 布局与 HUD 样式\nexports: [\"#game-canvas\",\".hud\",\".score\",\".pause-btn\"]\ntags: [\"game\",\"canvas\",\"fullscreen\",\"3d\"]\nAP-MODULE-HEADER END */\n\n* { margin: 0; padding: 0; box-sizing: border-box; }\nbody { background: #000; overflow: hidden; }\n#game-canvas { display: block; width: 100vw; height: 100vh; }\n.hud { position: fixed; top: 16px; left: 16px; color: #fff; font-family: monospace; }\n.score { font-size: 2rem; font-weight: bold; }\n.pause-btn { position: fixed; top: 16px; right: 16px; padding: 8px 16px;\n             background: rgba(255,255,255,.15); color: #fff;\n             border: 1px solid rgba(255,255,255,.4); border-radius: 6px;\n             font-size: 1rem; cursor: pointer; }"
  }

工具返回:
  { "ok": true, "name": "game-theme" }

──────────────────────────────────────────
Turn 3  创建游戏页面
──────────────────────────────────────────
tool_call: create_page
arguments:
  {
    "name"    : "3d-game",
    "title"   : "3D Game",
    "app_name": "MyApp",
    "summary" : "基于 Three.js 的简单 3D 旋转立方体游戏，含 HUD 计分和暂停功能",
    "modules" : ["game-theme"],
    "show"    : true,
    "html"    : "<!DOCTYPE html>\n<html lang=\"zh\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n  <title>3D Game</title>\n  <style id=\"game-theme-inline\">/* 由 game-theme 模块提供，运行时替换为外链 */\n  * { margin:0; padding:0; box-sizing:border-box; }\n  body { background:#000; overflow:hidden; }\n  #game-canvas { display:block; width:100vw; height:100vh; }\n  .hud { position:fixed; top:16px; left:16px; color:#fff; font-family:monospace; }\n  .score { font-size:2rem; font-weight:bold; }\n  .pause-btn { position:fixed; top:16px; right:16px; padding:8px 16px;\n               background:rgba(255,255,255,.15); color:#fff;\n               border:1px solid rgba(255,255,255,.4); border-radius:6px;\n               font-size:1rem; cursor:pointer; }\n  </style>\n</head>\n<body>\n  <canvas id=\"game-canvas\"></canvas>\n  <div class=\"hud\">\n    <div class=\"score\" id=\"score\">Score: 0</div>\n  </div>\n  <button class=\"pause-btn\" id=\"pause-btn\">Pause</button>\n\n  <script src=\"https://cdn.jsdelivr.net/npm/three@0.162/build/three.min.js\"></script>\n  <script>\n    // ── scene setup ──────────────────────────────────────────\n    const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('game-canvas'), antialias: true });\n    renderer.setSize(window.innerWidth, window.innerHeight);\n    const scene  = new THREE.Scene();\n    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);\n    camera.position.z = 5;\n\n    // ── cube ─────────────────────────────────────────────────\n    const geometry = new THREE.BoxGeometry();\n    const material = new THREE.MeshNormalMaterial();\n    const cube     = new THREE.Mesh(geometry, material);\n    scene.add(cube);\n\n    // ── lights ────────────────────────────────────────────────\n    scene.add(new THREE.AmbientLight(0xffffff, 0.5));\n    const dir = new THREE.DirectionalLight(0xffffff, 1);\n    dir.position.set(5, 5, 5);\n    scene.add(dir);\n\n    // ── game state ────────────────────────────────────────────\n    let score = 0, paused = false;\n    const scoreEl = document.getElementById('score');\n    const pauseBtn = document.getElementById('pause-btn');\n\n    pauseBtn.addEventListener('click', () => {\n      paused = !paused;\n      pauseBtn.textContent = paused ? 'Resume' : 'Pause';\n    });\n\n    // ── resize ────────────────────────────────────────────────\n    window.addEventListener('resize', () => {\n      camera.aspect = window.innerWidth / window.innerHeight;\n      camera.updateProjectionMatrix();\n      renderer.setSize(window.innerWidth, window.innerHeight);\n    });\n\n    // ── render loop ───────────────────────────────────────────\n    function animate() {\n      requestAnimationFrame(animate);\n      if (!paused) {\n        cube.rotation.x += 0.01;\n        cube.rotation.y += 0.015;\n        score++;\n        scoreEl.textContent = 'Score: ' + score;\n      }\n      renderer.render(scene, camera);\n    }\n    animate();\n  </script>\n</body>\n</html>"
  }

工具返回:
  { "ok": true, "name": "3d-game", "shown": true }

══════════════════════════════════════════
AI 最终回复用户
══════════════════════════════════════════
  "已创建并打开 3D Game 页面！
   • 一个彩虹色旋转立方体（Three.js WebGL）正在屏幕上运行
   • 右上角有暂停/继续按钮，左上角显示实时得分
   • 已注册 game-theme 模块供后续复用
   需要调整玩法或样式，直接告诉我即可。"
```

---

### 3.4 失败场景 A：HTML 包含语法错误 / CDN 不可用

```
工具返回（create_page）:
  { "ok": false, "error": "HTML missing closing </html> tag." }

AI 回复用户:
  "创建失败：HTML 中缺少 </html> 结束标签，正在自动修正并重试……"
  [自动修正后重新调用 create_page]
```

---

### 3.5 失败场景 B：模块创建时 name 冲突

```
工具返回（create_module）:
  { "ok": false, "error": "Module 'game-theme' already exists. Use update_module to modify it." }

AI 推理:
  "game-theme 已存在，调用 get_module 查看是否已满足需求。"

tool_call: get_module  →  { "name": "game-theme" }

工具返回: { "ok": true, "module": { ...已有内容满足需求... } }

AI 推理:
  "现有 game-theme 内容已满足游戏需求，直接复用，跳过 create_module，去创建页面。"
  [继续 Turn 3 的 create_page]
```

---

### 3.6 失败场景 C：WebView bridge 未连接（show 失败）

```
create_page 调用时 show: true  →
工具返回:
  { "ok": true, "name": "3d-game", "shown": false, "showError": "No bridge configured." }

AI 回复用户:
  "3D Game 页面已保存到注册中心，但 WebView 尚未连接，无法立即显示。
   请确认 App 端已配置 LiveBridge（或 MockBridge），连接成功后告诉我，
   我会立即调用 show_page 为您打开。"
```

---

## 四、宿主 App 的完整集成代码（TypeScript 参考）

```ts
import OpenAI from "openai";
import { ApHtml, MemoryStorage, LiveBridge } from "aphtml";

// 1. 初始化
const bridge = new LiveBridge(7788);
const ap = new ApHtml({ storage: new MemoryStorage(), bridge });

// 2. 构造 system prompt（含当前 registry 快照）
async function buildSystemPrompt(): Promise<string> {
  const pages   = await ap.exec("list_pages", {});
  const modules = await ap.exec("summarize_modules", {});

  return `You are an AI UI controller for a mobile app's WebView.

Rules: ...（同上文）...

Current pages:
${JSON.stringify(pages.pages ?? [], null, 2)}

Current modules:
${modules.summary ?? "(none)"}`;
}

// 3. 对话循环
const openai = new OpenAI();
const history: OpenAI.ChatCompletionMessageParam[] = [];

async function chat(userMessage: string) {
  history.push({ role: "user", content: userMessage });

  let response = await openai.chat.completions.create({
    model: "gpt-4o",
    messages: [
      { role: "system", content: await buildSystemPrompt() },
      ...history,
    ],
    tools: ap.getTools().map(t => ({
      type: "function" as const,
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    })),
    tool_choice: "auto",
  });

  // 4. 工具调用循环
  while (response.choices[0].finish_reason === "tool_calls") {
    const toolCalls = response.choices[0].message.tool_calls ?? [];
    const toolResults: OpenAI.ChatCompletionToolMessageParam[] = [];

    for (const tc of toolCalls) {
      const args   = JSON.parse(tc.function.arguments);
      const result = await ap.exec(tc.function.name, args);
      toolResults.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(result),
      });
    }

    history.push(response.choices[0].message);
    history.push(...toolResults);

    response = await openai.chat.completions.create({
      model: "gpt-4o",
      messages: [
        { role: "system", content: await buildSystemPrompt() },
        ...history,
      ],
      tools: ap.getTools().map(t => ({
        type: "function" as const,
        function: { name: t.name, description: t.description, parameters: t.inputSchema },
      })),
      tool_choice: "auto",
    });
  }

  const reply = response.choices[0].message.content ?? "";
  history.push({ role: "assistant", content: reply });
  return reply;
}

// 5. 测试
const r1 = await chat("打开 weather app");
console.log(r1);
// → "已为您打开天气页面，WebView 正在显示今日天气和未来 7 天预报。"

const r2 = await chat("帮我创建一个 3d game 页面");
console.log(r2);
// → "已创建并打开 3D Game 页面！旋转立方体正在运行，右上角有暂停按钮……"
```
