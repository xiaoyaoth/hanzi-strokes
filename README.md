# 一笔一画

输入一句话，点字查看笔顺。可以整字循环，或选择每 3、4、5、6 笔循环，再点「下一组」继续。

在田字格里向左滑进入下一项，向右滑回到上一项。「整个字」档切换汉字，按笔画循环时切换当前字的笔画组。

## 安装与离线使用

打开 [一笔一画](https://xiaoyaoth.github.io/hanzi-strokes/)。手机上可从浏览器菜单添加到主屏幕，电脑上可通过浏览器的安装入口打开。第一次联网访问会缓存网页和全部笔顺数据，缓存完成后可以断网使用。

## 本地预览

```sh
python3 -m http.server 8000
```

打开 [http://localhost:8000](http://localhost:8000) 测试安装和离线缓存。

## 发布

GitHub Pages 从 `main` 分支根目录发布静态文件。修改发布资源后，递增 `sw.js` 中的缓存版本。

## 笔顺数据

数据来自 [Hanzi Writer Data 2.0.1](https://github.com/chanind/hanzi-writer-data)，由 Make Me a Hanzi 和 Arphic 字体衍生而来。本站将原始字形记录按码点分组，用于浏览器离线加载。[Arphic Public License](data/ARPHICPL.TXT)
