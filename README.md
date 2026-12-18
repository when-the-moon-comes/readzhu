# 读助（ReadZhu）

读助是一款本地优先的 EPUB 阅读工作台，包含书架、阅读进度恢复、简单专注、个人笔记与按需 AI 笔记辅助。论文阅读器已从本项目移除。

## 启动

这是一个静态前端项目。可使用任意静态文件服务器从项目根目录提供文件，例如：

```powershell
python -m http.server 8000
```

然后访问 `http://localhost:8000`。建议使用本地服务器，而不是直接打开 `file://` 页面，以便使用浏览器的本地文件读取能力。

## 主要内容

- `index.html`：阅读工作台入口
- `assets/reader-v3.js`：书架、EPUB 阅读、简单专注、笔记与设置交互
- `assets/epub-reader.js`：EPUB 导入与内容解析
- `assets/reader-storage.js`：本地阅读数据存储
- `assets/reader.css`、`assets/reader-v3.css`：界面样式
- `assets/audio/`：阅读环境音

## 数据与隐私

书籍、阅读进度、书签和笔记保存在当前浏览器本地。AI 笔记辅助需要用户自行配置兼容 Responses API 的服务；发送文本前会展示范围确认。不要把 API Key、个人书籍或阅读数据提交到公开仓库。

## 限制

当前项目面向 EPUB 阅读；不提供 PDF/论文导入、OCR 或论文解析能力。浏览器存储会随站点数据清理而清除。AI 服务的费用、数据处理方式和可用性取决于用户配置的服务商。
