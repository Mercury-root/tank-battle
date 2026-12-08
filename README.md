# 坦克大战 · TANK BATTLE

一款用 **HTML5 Canvas + 原生 JavaScript** 制作的俯视角街机坦克生存游戏。无需框架、无需构建、没有外部资源，打开网页即可开战。

**🎮 在线试玩：[mercury-root.github.io/tank-battle](https://mercury-root.github.io/tank-battle/)**

驾驶孤军战车穿越钢铁废墟，击退一波又一波敌军。砖墙可以被炮火摧毁，钢墙则能提供永久掩体；击毁敌军有机会掉落护盾、速射、三连炮和装甲修复补给。

![坦克大战主菜单](docs/preview-menu.png)

## 玩法特色

- **无尽波次** — 敌军数量、强度与火力随波次提升，每 5 波会出现大型指挥战车。
- **四种敌军单位** — 轻型战车、突袭战车、重装战车与指挥战车，各自拥有不同的速度、装甲和弹幕。
- **可破坏战场** — 砖墙承受两次炮击后碎裂，钢墙不可摧毁；敌我双方的炮弹都会改变地形。
- **战地补给** — 护盾、速射、三连炮与装甲修复，拾取后立即生效。
- **街机手感** — 炮口火焰、履带痕迹、爆炸粒子、屏幕震动、命中反馈和合成器音效。
- **随时开打** — 键鼠与触屏双支持，手机横屏会自动显示双虚拟摇杆。
- **本地纪录** — 最高分保存在浏览器 `localStorage` 中，无需账号。
- **零依赖** — 仅三个静态文件，可直接部署到 GitHub Pages、Netlify 或任意静态服务器。

![战斗画面](docs/preview-battle.png)

## 操作方式

| 操作 | 键盘 / 鼠标 | 触屏 |
| --- | --- | --- |
| 驾驶战车 | `WASD` 或方向键 | 左侧虚拟摇杆 |
| 瞄准 | 移动鼠标 | 右侧虚拟摇杆 |
| 开火 | 鼠标左键 / `Space` | 推动右侧摇杆时自动开火 |
| 暂停 / 继续 | `P` 或 `Esc` | 右上角暂停按钮 |
| 开始 / 再战 | `Enter` 或点击按钮 | 点击按钮 |

> 若没有移动鼠标，炮塔会自动瞄准最近的敌军，方便纯键盘游玩。

## 本地运行

直接双击 `index.html` 即可游玩。若想使用本地服务器：

```bash
# 任选一种
python -m http.server 8000
npx serve .
```

然后访问 <http://localhost:8000>。

## 部署到 GitHub Pages

1. 将仓库推送到 GitHub。
2. 打开仓库的 **Settings → Pages**。
3. 在 **Build and deployment** 中选择 **Deploy from a branch**。
4. 选择 `main` 分支和 `/ (root)` 目录，保存。
5. 稍等片刻，通过 `https://<你的用户名>.github.io/<仓库名>/` 访问。

游戏不需要任何构建步骤，Pages 会直接发布静态文件。

## 项目结构

```text
.
├── index.html    # 页面结构、菜单与 HUD
├── style.css     # 界面样式、响应式与触屏控件
├── game.js       # 游戏循环、AI、碰撞、特效与音效
├── docs/         # README 预览图
├── LICENSE
└── README.md
```

## 实现要点

- 使用 `requestAnimationFrame` 与固定上限的时间步长，保持移动和弹道在不同刷新率下稳定。
- 圆形与 AABB 碰撞用于战车、墙体和炮弹判定；移动按 X/Y 轴分别解算，可沿墙滑行。
- 敌军 AI 根据距离选择追击、后撤或绕行，并通过前向探测选择可通行的方向。
- 音效由 Web Audio API 实时合成，不加载任何音频文件；右上角可随时静音。
- Canvas 根据 `devicePixelRatio` 缩放，保证高分屏下文字和线条清晰。

## 浏览器支持

最新版 Chrome、Edge、Firefox、Safari。需要支持 Canvas 2D、Pointer Events 与 Web Audio API。

## License

[MIT](LICENSE) © 2026 TANK BATTLE contributors
