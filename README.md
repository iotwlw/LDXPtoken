# ldxptoken Chrome 插件

第一版实现了订单页本地登记、店铺匹配、有效天数计算、卡密结果页手动填充、店铺统计和 CSV 导出。

## 安装

1. 打开 Chrome 扩展程序页面。
2. 开启开发者模式。
3. 选择“加载已解压的扩展程序”。
4. 选择本仓库目录：`D:\AmazonCode\ExtensionHub\ldxp`。

## 使用

打开 `https://pay.ldxp.cn/order` 后，插件会在识别到的订单行旁注入登记区域。点击“编辑”打开右侧抽屉，可填写店铺、过期时间、卡密、联系方式和备注。

扩展弹窗展示店铺表现统计，并可导出包含完整登记信息的 CSV。导出文件会包含卡密和联系方式，请自行妥善保存。

## 本地测试夹具

可直接打开：

```text
test/fixture/order-page.html
```

测试夹具使用 `localStorage` 作为 `chrome.storage.local` 的替代，便于在普通页面中验证内容脚本交互。
