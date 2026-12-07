spark-dash plugin for Windows
=============================

Prerequisite: DeepSeek Harness is installed on this PC and has been started at
least once (the first start creates the profile the plugin goes into).

Steps:
  1. Double-click  install.cmd
  2. When it prints "done", quit DeepSeek Harness completely (tray icon -> Quit)
     and start it again
  3. The sidebar shows "Spark Manager"; the tools spark_status / spark_models /
     spark_dashboard appear

If Windows warns about an unknown publisher, choose "Run anyway". If the file
came from a browser download and will not run, right-click install.cmd ->
Properties -> Unblock -> OK.

If it fails:
  - send install-log.txt (created next to this file) back to the administrator
  - nothing is deleted; an older plugin copy is kept as .dsh-spark-dash.bak-<time>

Authorisation:
  - the panel first shows "not approved yet": press "ask the owner for access"
  - the owner approves it on their own machine, then the models appear
