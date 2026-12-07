spark-dash 插件安装包（Windows）
================================

前提：这台电脑已经安装 DeepSeek Harness，并且启动过至少一次
（第一次启动会创建 profile，插件需要写进这个 profile）。

步骤：
1. 双击「装上插件.cmd」
2. 看到「完成」后，完全退出 DSH（托盘图标右键 → Quit），再重新打开
3. 侧边栏出现「Spark 管理」即成功；工具列表里会出现 spark_status / spark_models / spark_dashboard

如果失败：
- 把同目录生成的 install-log.txt 发回给管理员
- 脚本不会删除任何东西，旧版本会备份为 .dsh-spark-dash.bak-<时间>

授权：
- 插件第一次打开会显示「尚未授权」，点「向管理员申请访问」，管理员在自己电脑上放行后即可使用
