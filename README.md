# 圣诞见 · Book Jonny Time

广州时间（`Asia/Shanghai`，UTC+8）：2026 年 12 月 22 日至 2027 年 1 月 3 日，每天中午 12:00–15:00、下午 15:00–18:00、晚上 18:00–21:00，共 39 个时段。静态页面无需构建，可部署到 GitHub Pages。

## 当前状态

已连接真实数据库：Supabase 项目 `book-jonny-time`（新加坡 `ap-southeast-1`，免费方案）。控制台：<https://supabase.com/dashboard/project/uazjcxcnoxeqmlkyjxmn>。线上地址：<https://oooorangejuice.github.io/book-jonny-time/>。免费项目长时间无人访问会被暂停，届时在控制台点 **Restore** 即可。

## 本地预览

在项目目录运行 `python3 -m http.server 8000 --bind 127.0.0.1`，打开 <http://127.0.0.1:8000/>。当前 `config.js` 已填好，本地预览也会写入**真实数据库**。如需只看 DEMO，临时把 `config.js` 两项改回空字符串（不要提交）；两项都留空时，页面明确显示 **DEMO**。用同一浏览器的两个标签页预览同步效果；模拟预约只保存时段 ID，不保存名字或备注，也不会为任何人留位。需要重置时，从该站点的浏览器存储中移除 `book-jonny-time-demo-2026-v2`。模拟预约需要浏览器支持 Web Locks；不支持时仍可浏览日程。

## 接入 Supabase 并发布（已完成，供重建参考）

1. 在 [Supabase](https://supabase.com/dashboard) 创建项目（免费方案即可）。使用项目所有者身份，在 **SQL Editor** 新建查询，完整运行 [`supabase/schema.sql`](supabase/schema.sql) 一次。脚本同时建立 39 个时段、匿名预约函数、访问控制和 Realtime 发布项。不要将 `jonny_private` 添加到 API 暴露架构或 Realtime publication。
2. 在项目 **Connect / API Keys** 页面复制 **Project URL** 和浏览器可用的 **Publishable key**（也可用旧版 `anon` key），填入 [`config.js`](config.js) 的两项。**禁止填入 `service_role` 或 Secret key**：前端文件和仓库都是公开的。
3. 本地刷新并在两个标签页打开。确认页面已退出 DEMO、能读取时段且预约后另一个标签页会更新。可以用测试预约验证，再通过下方的 SQL 释放该时段。测试时段必须尚未开始。
4. 确认当前凭据指向个人帐号 `OOOOrangeJuice`，再将文件推到其公开仓库 `book-jonny-time` 的 `main` 分支。在仓库 **Settings → Pages** 中选 **Deploy from a branch → main → /(root)** 并保存。等待 Pages 部署，然后打开显示的 HTTPS 链接再试一次。没有 Supabase 配置时，发布的页面仍然只是 DEMO，不要把它当作正式预约入口。

## 查看或取消预约

Jonny 可以在 Supabase **Table Editor** 的架构下拉菜单选 `jonny_private`，打开 `bookings`；如果界面没有列出该架构，在 **SQL Editor** 查询：

```sql
select slot_id, booker_name, note, created_at
from jonny_private.bookings
order by slot_id;
```

若朋友联系 Jonny 取消，请在 **SQL Editor** 执行以下事务，把示例 ID 两处都换成要释放的时段。不要单独删除表中的预约或手工翻转可用状态，以免两个表失去同步。

```sql
begin;
update public.jonny_slots set booked = false where slot_id = '2026-12-23-pm';
delete from jonny_private.bookings where slot_id = '2026-12-23-pm';
commit;
```

访客只能读取时段 ID 和是否已约；浏览器通过 Realtime 接收变更通知，再读取公开状态，并在重连、返回页面和定时刷新时同步。预约函数在事务内锁定该时段，检查广州当地的开始时间，并以数据库主键保证同一时段只接受一组预约。失去响应时，同一页面的「重试确认」会查询/重试同一请求，不会再占一个时段。刷新或关闭页面后若不确定是否订上，请直接找 Jonny 核对。

无需帐号。名字必填，备注或联系方式选填；均不对访客公开。服务端限制可预约时段、输入长度并拒绝填了隐藏字段的请求。这些只是基础限制，不防有意批量占位；公开链接建议只发给朋友。活动结束后，可由项目所有者删除不再需要的私人记录。
