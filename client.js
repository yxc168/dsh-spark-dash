(() => {
  // src/client/core.js
  var React = null;
  function setReact(value) {
    React = value;
  }
  var getReact = () => React;
  var h = (...args) => React.createElement(...args);
  var useEffect = (...args) => React.useEffect(...args);
  var useRef = (...args) => React.useRef(...args);
  var useState = (...args) => React.useState(...args);
  var useSyncExternalStore = (...args) => React.useSyncExternalStore(...args);
  var BUNDLE = true ? "0.61.4" : "0.0.0-dev";
  var fill = (text, vars) => String(text).replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? "");
  var IS_WINDOWS = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");
  var quitHint = (t2) => IS_WINDOWS ? t2("quitHintWin") : t2("quitHintMac");
  var isOpen = false;
  var listeners = /* @__PURE__ */ new Set();
  var notify = () => listeners.forEach((fn) => fn());
  var setOpen = (value) => {
    isOpen = value;
    notify();
  };
  var subscribe = (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  var useIsOpen = () => useSyncExternalStore(subscribe, () => isOpen, () => isOpen);
  var listKey = (value) => Array.isArray(value) ? value.join(",") : "";
  var traceStep = (event, detail = null) => {
    try {
      if (typeof fetch !== "function") return;
      void fetch("/spark-dash/api/trace", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event, detail, at: Date.now() }),
        keepalive: true
      }).catch(() => {
      });
    } catch {
    }
  };
  var featureLevel = (version) => String(version ?? "").split(".").slice(0, 2).join(".");
  var tps = (value) => typeof value === "number" && Number.isFinite(value) ? value.toFixed(1) : "\u2014";
  var secs = (ms) => typeof ms === "number" && Number.isFinite(ms) ? `${(ms / 1e3).toFixed(1)}s` : "\u2014";
  var kb = (n) => typeof n === "number" ? `${Math.round(n / 1024)}K` : "\u2014";
  var bigNumber = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return "\u2014";
    if (n >= 1e8) return `${(n / 1e8).toFixed(1)} \u4EBF`;
    if (n >= 1e4) return `${(n / 1e4).toFixed(0)} \u4E07`;
    return String(Math.round(n));
  };
  function optionalService(ctx, name) {
    try {
      return ctx?.[name] ?? null;
    } catch {
      return null;
    }
  }
  async function api(path, options) {
    const res = await fetch(path, { headers: { Accept: "application/json" }, ...options ?? {} });
    const json = await res.json().catch(() => null);
    if (!json) throw new Error(`unexpected answer from ${path}`);
    return json;
  }

  // src/client/i18n.js
  var DICT = {
    en: {
      title: "Spark dash",
      open: "Spark",
      close: "Close",
      refresh: "Refresh",
      loading: "Loading\u2026",
      error: "Error",
      tabOverview: "Spark",
      tabTodos: "Todos",
      tabAiAgent: "AI Agent",
      tabProjects: "Projects",
      tabUsers: "Users",
      tabModels: "Models",
      tabServices: "Small models",
      tabAgents: "Agents",
      tabBench: "128K bench",
      tabDevices: "Devices",
      usage: "Usage",
      usagePlatform: "Spark total (cumulative)",
      usageMine: "My activity",
      genTokens: "generated tokens",
      cacheHit: "prefix-cache hit",
      inFlight: "in flight",
      panelReads: "panel reads",
      logins: "sign-ins",
      lastLogin: "last sign-in",
      usageHint: "Token totals are the whole engine: your agents talk to it directly, so they are shared. The figures under your account count this panel only.",
      adminOnlyAction: "only an admin can do this",
      gatewayAddress: "Access address",
      gatewayAdmin: "this machine is the admin",
      gatewayGuest: "approved guest",
      gatewayUnpaired: "not approved yet",
      deviceName: "This device",
      revoke: "Revoke",
      auditLog: "Recent activity",
      ttlDays: "days",
      deviceScope: "read-only",
      expires: "expires",
      lastSeen: "last seen",
      adminOnly: "only the admin machine can do this",
      pluginVersion: "Plugin",
      updateAvailable: "update available",
      updateNow: "Update now",
      updating: "Updating\u2026",
      upToDate: "up to date",
      updateDone: "installed \u2014 restart DSH to take effect",
      checkUpdate: "Check for updates",
      updateChannel: "channel",
      rollbackTo: "Roll back",
      mustUpgrade: "A newer version is required",
      upgradeAvailable: "Version v{version} is available",
      restartApply: "Installed \u2014 restart DSH to apply",
      mustUpgradeHint: "This panel stays locked until the update is installed and DeepSeek Harness is fully restarted. Running tasks are not interrupted; the new code takes effect on the next launch.",
      upgradeNow: "Update now",
      upgradeInstalled: "Update installed",
      upgradeLocked: "Locked until DeepSeek Harness is restarted",
      upgradeFailed: "Update failed",
      quitHintMac: "press \u2318Q to quit completely",
      quitHintWin: "right-click the DeepSeek Harness icon in the notification area and choose Quit",
      badgeUpdate: "update",
      signIn: "Sign in",
      signUp: "Request an account",
      username: "Username",
      password: "Password",
      signedInAs: "signed in as",
      signOut: "Sign out",
      loginFailed: "Sign-in failed",
      account: "Account",
      signedInDevices: "Signed-in devices",
      noSessions: "no active session",
      kickOff: "Sign out",
      createAdmin: "Create an admin account",
      feedback: "Report a problem",
      signInHint: "Sign in, or ask the owner to approve a new account",
      memberAccountHint: "The owner approves your account before you can sign in.",
      pendingNote: "Registration sent. The owner approves it; then sign in with the same username and password.",
      pendingList: "Waiting for approval",
      noPending: "no pending request",
      approve: "Approve",
      reject: "Reject",
      tokensMine: "My tokens",
      tokensNeedLogin: "Sign in with your account to count requests; only calls through the gateway are counted.",
      requests: "requests",
      sites: "Company sites",
      sitesHint: "Opens in your default browser.",
      trendShow: "7-day trend",
      trendHide: "Hide trend",
      trendTitle: "Tokens per day, last 7 days",
      sitesEmpty: "No site card yet. The owner can add the first one below.",
      sitesAdmin: "Maintain these cards",
      siteName: "Name",
      siteUrl: "URL",
      siteAdd: "Add card",
      siteSave: "Save card",
      siteEdit: "Edit",
      deleteSite: "Delete",
      capTabOverview: "Overview",
      capTabTodos: "Todos (tab)",
      capTabProjects: "Projects (tab)",
      capTodosViewAll: "Team todos (view & manage all)",
      capTabAgents: "Write to agents (tab)",
      resetPasswordPlaceholder: "New password (\u22658 chars)",
      resetPasswordSave: "Save password",
      usersSecPeople: "People & Access",
      usersColUser: "Account",
      usersColRole: "Role",
      usersColProjects: "Project access",
      usersColMenus: "Menus",
      usersColUsage: "Tokens",
      usersColActions: "Actions",
      usersShowDisabled: "Show disabled",
      usersAdminAll: "All (admin)",
      usersPickerHint: "A checked menu opens everything inside it; unchecking revokes the whole menu",
      usersPickerProjects: "Project access",
      usersPickerMenus: "Menu permissions",
      usersSystemFunctions: "System functions: \u5F85\u529E (everyone, not granted \u2014 they only limit which data is visible)",
      usersSecSystem: "Devices & System",
      usersSearchPlaceholder: "Search by username or role note\u2026",
      usersMoreActions: "More",
      usersDeleteConfirm: "Confirm delete?",
      usersNoMatches: "No matching members.",
      usersAddChip: "+ Add",
      sendToAi: "Send to AI",
      sendToAiCopied: "Context copied to clipboard \u2014 paste into chat",
      commentsTitle: "Comments",
      commentPlaceholder: "Add a progress note and press Enter\u2026",
      commentSend: "Post",
      commentEmpty: "No comments yet.",
      feishuNotifyTitle: "Feishu Group Webhook (Default)",
      feishuNotifyHint: "Async notifications on new todos, transfers, completions, and new project reqs/bugs. Full Webhook URL is never echoed back.",
      feishuWebhookUrl: "Webhook URL (leave blank to keep current)",
      feishuSecret: "Signing secret (optional)",
      feishuEnabled: "Enabled",
      feishuSave: "Save webhook",
      feishuTest: "Send test",
      feishuClear: "Clear",
      feishuConfigured: "Configured",
      feishuNotConfigured: "Not set",
      feishuSaved: "Notification settings saved",
      feishuTestOk: "Test message sent to Feishu group",
      feishuProjectOverride: "Project Feishu Webhook (optional, overrides global)",
      todoNew: "+ New todo",
      todoEdit: "Edit",
      todoSave: "Save",
      todoCreate: "Create",
      todoEmpty: "No todo in this view.",
      todoScopeMine: "Assigned to me",
      todoScopeCreated: "Created by me",
      todoScopeAll: "Team all",
      todoStatusOpen: "Open",
      todoStatusInProgress: "In progress",
      todoStatusDone: "Done",
      todoFilterOpen: "Open",
      todoFilterDone: "Completed",
      todoFilterAll: "All",
      todoPriority: "Priority",
      todoPriorityHigh: "High",
      todoPriorityNormal: "Normal",
      todoPriorityLow: "Low",
      todoTitle: "Title",
      todoDescription: "Details (optional)",
      todoAssignee: "Assignee",
      todoCreator: "Creator",
      todoDueDate: "Due date (optional)",
      todoOverdue: "Overdue",
      todoStart: "Start",
      todoComplete: "Done",
      todoReopen: "Reopen",
      todoReassign: "Reassign",
      todoDelete: "Delete",
      todoDeleteConfirm: "Confirm delete",
      todoNoMembers: "No active member available.",
      todoBadgeHint: "open todo(s)",
      todoAiHint: "Tip: You can also assign, check or close todos directly in DeepSeek Harness chat with natural language \u2014 AI previews before saving.",
      accountNote: "Role / alias",
      accountNotePlaceholder: "e.g. Warehouse A5 / Lao Wang",
      accountNoteSave: "Save",
      orgsAndProjects: "Organizations & projects",
      orgsAndProjectsHint: "Regular members only see projects they are authorized for and teammates sharing a project. Click a project chip on an account row to grant or revoke access.",
      orgName: "Organization name",
      orgAdd: "Add org",
      orgSave: "Save org",
      orgDelete: "Delete",
      projectOrg: "Organization",
      projectName: "Project name",
      projectAliases: "Aliases (optional)",
      projectAliasesHint: "Comma or / separated, e.g. Songshu HF / Hefei",
      projectDesc: "Description (optional)",
      projectAdd: "Add project",
      projectSave: "Save project",
      projectArchive: "Archive",
      projectActivate: "Restore",
      projectArchived: "archived",
      projectActive: "active",
      authorizedProjects: "Authorized projects",
      noProjects: "No project yet.",
      todoProject: "Project",
      todoProjectAll: "All projects",
      todoProjectNone: "Unassigned",
      todoNlPlaceholder: 'Describe one or more tasks in plain language, e.g. "Songshu HF: ask Yanhong to finish Nov billing by tomorrow, high priority"',
      todoNlParse: "AI Parse",
      todoNlParsing: "Parsing\u2026",
      todoManualToggle: "Manual form",
      todoDraftsTitle: "Preview before publishing",
      todoDraftPublish: "Confirm & publish",
      todoDraftPublishing: "Publishing\u2026",
      todoDraftClear: "Clear",
      todoDraftRemove: "Remove",
      todoDraftsPublished: "Published",
      todoDraftSelectAssignee: "Select assignee\u2026",
      todoSwitchManual: "Switch to manual form",
      sidebarNewTodoTitle: "New team todo",
      sidebarTransferTodoTitle: "Incoming task transfer",
      sidebarCompletedTodoTitle: "Todo completed with reply",
      sidebarOpenTodos: "Open todos",
      todoReplyAction: "Reply",
      todoReplyEdit: "Edit reply",
      todoReplyPlaceholder: "Enter reply text, results, links, or paste tables (up to 8000 chars)\u2026",
      todoReplyContinue: "Save & continue later",
      todoReplyComplete: "Complete task",
      todoReplyRequireHint: "Enter reply text or upload at least 1 attachment before completing.",
      todoReplyLabel: "Reply",
      todoSummaryLabel: "Summary",
      todoAttachments: "Attachments",
      todoUploadAttachment: "Upload attachment",
      todoUploading: "Uploading\u2026",
      todoDownload: "Download",
      todoRemoveAttachment: "Remove",
      todoTransferAction: "Transfer",
      todoTransferTarget: "Transfer to colleague",
      todoTransferNote: "Transfer note (optional)",
      todoTransferSend: "Send transfer request",
      todoTransferPending: "Awaiting acceptance by",
      todoTransferCancel: "Cancel transfer",
      todoTransferIncomingTitle: "Pending task transfers to you",
      todoTransferAccept: "Accept",
      todoTransferReject: "Return",
      todoTransferRejectNote: "Reason for returning (optional)",
      todoTransferRejectedBy: "Returned by",
      todoSyncedBadge: "Synced",
      todoDraftSelectProject: "Link a project? (required)\u2026",
      todoProjectUnlinkedOffice: "No project (general office task)",
      todoDraftProjectRequired: "Please confirm whether to link a project or choose general office task.",
      projectsTitle: "Projects",
      projectsEmpty: "No authorized projects yet.",
      projectUrl: "Project URL (optional)",
      projectOpenSite: "Open site \u2197",
      projectSubmitReq: "Submit requirement",
      projectSubmitBug: "Report bug",
      projectViewInbox: "Review inbox",
      projectInboxTitle: "Pending requirements / bugs & linked todos",
      projectInboxEmpty: "No requirements, bugs, or linked todos yet.",
      projectPendingReqs: "Pending reqs",
      projectPendingBugs: "Pending bugs",
      projectLinkedTodos: "Linked todos",
      projectItemKindReq: "Requirement",
      projectItemKindBug: "Bug",
      projectItemTitle: "Title (optional \u2014 auto-filled from first line)",
      projectItemContent: "Describe the requirement or bug in plain language\u2026",
      projectItemSubmit: "Submit",
      projectItemStatusPending: "Pending review",
      projectItemStatusAccepted: "Accepted",
      projectItemStatusDone: "Done",
      projectItemStatusRejected: "Rejected",
      projectItemResolution: "Resolution note",
      projectTodoStageReady: "Ready for review",
      projectTodoStageWaiting: "Awaiting feedback",
      sidebarPendingInbox: "Pending project reviews",
      mcpAccess: "MCP Access (Antigravity / ZCode / Hermes / MiMo)",
      mcpAccessHint: "Connect any MCP-compatible AI agent to your authorized projects and todos using a personal Bearer token. The server stores only its SHA-256 hash.",
      mcpExpand: "Show MCP setup",
      mcpCollapse: "Hide MCP setup",
      mcpEndpoint: "Endpoint URL",
      mcpTokenStatus: "Personal token",
      mcpTokenActive: "Active",
      mcpTokenNone: "Not issued",
      mcpTokenGenerate: "Generate token",
      mcpTokenRotate: "Rotate token",
      mcpTokenRevoke: "Revoke",
      mcpTokenOnceWarn: "Shown once only \u2014 copy it now. Refreshing or closing hides the plaintext permanently.",
      mcpTokenIssued: "Token generated \u2014 copy it now.",
      mcpTokenRevoked: "Token revoked.",
      mcpCopyToken: "Copy token",
      mcpCopyConfig: "Copy config",
      mcpCopied: "Copied",
      mcpConfigSample: "Config example (replace placeholder with your token)",
      capCardSites: "Company site cards",
      capWriteAgents: "Write button",
      capMetrics: "Machine metrics",
      agentsAutoNote: "Written automatically after sign-in: this model is the default in DSH.",
      previewEnter: "Member view",
      previewExit: "Exit preview",
      previewBadge: "preview: member",
      previewHint: "Render this page with a member's permissions. Requests still run as the owner, so the data stays real. Click again to return.",
      agentsPick: "Pick a model, write it to your agents",
      agentsPickHint: "One card per model. Pick the running one and it is written to DSH, ZCode, Hermes and MiMo in one go.",
      writeToAgent: "Write to agents",
      switchFirst: "Switch to this model first (Models tab)",
      noRunningModel: "No model is running right now. Start one from the Models tab, then come back.",
      runningNow: "running",
      notRunning: "not running",
      siteHefei: "Three Squirrels \xB7 Hefei",
      siteChangsha: "Three Squirrels \xB7 Changsha",
      back: "\u2190 Back",
      usageAttribution: "Token counts cover requests that go through the plugin gateway.",
      connecting: "connecting to the authorisation gateway\u2026",
      retry: "Retry",
      restartApp: "Restart DSH",
      restartTitle: "Restart DeepSeek Harness?",
      restartWarn: "The app closes now and reopens by itself in a few seconds. Unsaved work in running tasks will be interrupted.",
      restartRunning: "tasks are still running. Restart anyway?",
      restarting: "restarting\u2026",
      restartConfirm: "Restart now",
      structural: "structure",
      checkFailed: "update check failed",
      feedbackSent: "report sent",
      feedbackHint: "Sends the version, platform, last error, agent write result, every plugin copy on disk and the config files it can find. Credentials are stripped before it leaves this machine.",
      feedbackList: "Problem reports",
      noFeedback: "no report yet",
      sendDiagnostics: "Send diagnostics",
      feedbackTitle: "Report a problem",
      feedbackPlaceholder: "What went wrong? (optional, but it helps)",
      feedbackSubmit: "Send",
      confirmTitle: "This is a destructive action",
      confirmTypeName: "Type the name to confirm",
      confirmYes: "Yes, do it",
      confirmWorking: "Working\u2026",
      cancel: "Cancel",
      showPassword: "Show",
      hidePassword: "Hide",
      createAdminHint: "Only an admin can do this. The new account can administer invitations and accounts.",
      createdAdmin: "admin account created",
      accounts: "Accounts",
      role: "role",
      status: "status",
      disable: "Disable",
      enable: "Enable",
      resetPassword: "Reset password",
      deleteAccount: "Delete",
      changePassword: "Change password",
      currentPassword: "Current password",
      newPassword: "New password",
      passwordChanged: "password changed",
      badgeRestart: "restart",
      rollbackDone: "rolled back \u2014 restart DSH to take effect",
      sourceTree: "running from a source checkout: self-update is disabled",
      tabDeploy: "Deploy",
      host: "Host",
      unreachable: "unreachable",
      reachable: "reachable",
      engines: "Engines",
      enginesEmpty: "No engine container running.",
      endpoint: "Endpoint",
      endpointEmpty: "No model endpoint answered.",
      via: "found via",
      context: "Context",
      port: "Port",
      version: "version",
      agentsNow: "Agents on this Mac",
      agentEmpty: "none configured",
      target: "Target",
      targetURL: "Base URL the agents will call",
      targetModel: "Served model id",
      targetContext: "Context window to declare",
      targetAlias: "Display name (optional)",
      preview: "Preview",
      write: "Write",
      rollback: "Roll back",
      writing: "Writing\u2026",
      result: "Result",
      entries: "entries",
      residue: "residue",
      syntax: "syntax",
      ok: "ok",
      bad: "invalid",
      skipped: "skipped",
      benchRun: "Run 128K",
      benchRunning: "Measuring\u2026 about a minute",
      benchEmpty: "No measurement yet.",
      benchHint: "A fresh 128K prompt per pass: prefill counts prompt tokens per second to the first token, decode counts generated tokens per second after it.",
      prefill: "prefill",
      decode: "decode",
      promptTokens: "prompt tokens",
      requested: "requested",
      history: "History",
      deployURL: "GitHub recipe link",
      aiDeploy: "Deploy with AI (background)",
      aiHealth: "AI health check",
      aiHealthHint: "Let DeepSeek inspect containers, ports, memory, GPU, gateway and agent configs. Read-only; nothing is changed.",
      aiHealthRun: "Run health check",
      logsTitle: "Runtime log",
      logsHint: "Last 200 lines of plugin.log. Start here when something misbehaves.",
      logsLoad: "Refresh log",
      preflightOk: "Preflight passed",
      preflightBlocked: "Preflight blocked",
      deployCheck: "Check only",
      deployStart: "Deploy",
      deployChecking: "Cloning and reading the recipe\u2026",
      deployPlan: "Recipe plan",
      deployStages: "Stages",
      deployHint: "\u201CCheck only\u201D clones and syncs the recipe, then stops \u2014 it never touches the engine that is already running. A real deploy starts this recipe on the Spark and waits for it to answer.",
      deployRunning: "Deploying\u2026",
      deployJobs: "Deploy jobs",
      deployInProgress: "Deploying",
      noJob: "No deploy started from here.",
      model: "Model",
      image: "Image",
      portHint: "port",
      modelsEmpty: "No model recipe found on this Spark.",
      modelReady: "ready",
      modelRunning: "running",
      modelBlocked: "blocked",
      modelsHint: "Everything already on the box: weights and image present, so a switch needs no download. Switching stops the engine that holds the port first.",
      switch: "Switch",
      switchAsk: "Switch?",
      switching: "Switching\u2026 this stops the current engine",
      weights: "weights",
      addRecipe: "Add a recipe",
      addSmallRecipe: "Add a small-model recipe",
      update: "Update",
      updateRunning: "Updating\u2026",
      updateBehind: "{{n}} commit(s) behind upstream",
      updateCurrent: "up to date with upstream",
      updateRestart: "restart after syncing",
      metrics: "Resources",
      memory: "Memory",
      disk: "Disk",
      power: "Power",
      temperature: "Temp",
      vram: "VRAM (shared)",
      perContainer: "Per-container disk",
      gpuUtil: "GPU",
      notReported: "not reported",
      noMetrics: "no host metrics yet",
      decodeRate: "Decode",
      idleCeiling: "single-stream ceiling (idle)",
      decoding: "decoding now",
      aggregate: "aggregate",
      streams: "streams",
      gpuUsage: "GPU",
      gpuTemp: "Temperature",
      powerNow: "Power",
      systemDraw: "system",
      energy24h: "Energy 24h",
      energy31d: "Energy 31d",
      memUsage: "Memory",
      diskUsage: "Disk",
      ctxWindow: "Context",
      queueSlots: "Slots",
      queued: "queued",
      ttft: "TTFT",
      ttftP95: "TTFT p95",
      tokensOut: "Output tokens",
      tokensIn: "Prompt tokens",
      perTokenEnergy: "per output token",
      sourceSparkdash: "source: sparkDash snapshot",
      sourceHost: "source: engine counters (sparkDash not answering)",
      oomRisk: "OOM risk",
      throttleWarn: "throttled",
      estimated: "estimated",
      freeSpace: "free",
      addRecipeHint: "Paste a GitHub recipe link, check it, then deploy.",
      check: "Check",
      deploy: "Deploy",
      capabilities: "Capabilities",
      capText: "text",
      capImage: "image",
      capVideo: "video",
      capAudio: "audio",
      capPdf: "pdf",
      capUnknown: "the engine did not declare any",
      capFromEngine: "read from the model itself, not typed by hand",
      remove: "Delete",
      kept: "kept",
      removeAsk: "Delete this model?",
      removePlanTitle: "This will remove",
      removeConfirm: "Delete everything",
      removing: "Deleting\u2026",
      removeDone: "Deleted and verified",
      servicesEmpty: "No small-model service found on this Spark.",
      servicesHint: "OCR, ASR and embedding services that are not chat recipes \u2014 start, stop or delete them here.",
      start: "Start",
      stop: "Stop",
      stopped: "stopped",
      runningState: "running",
      hostStale: "Host module {{host}} is older than this page ({{page}}) \u2014 quit and reopen DeepSeek Harness to load the new logic."
    },
    zh: {
      title: "Spark \u7BA1\u7406",
      open: "Spark",
      close: "\u5173\u95ED",
      refresh: "\u5237\u65B0",
      loading: "\u52A0\u8F7D\u4E2D\u2026",
      error: "\u9519\u8BEF",
      tabOverview: "Spark \u6982\u89C8",
      tabTodos: "\u5F85\u529E",
      tabAiAgent: "AI Agent",
      tabProjects: "\u9879\u76EE",
      tabUsers: "\u7528\u6237\u7BA1\u7406",
      tabModels: "\u6A21\u578B\u7BA1\u7406",
      tabServices: "\u5C0F\u6A21\u578B",
      tabAgents: "Agent",
      tabBench: "128K \u57FA\u51C6",
      tabDevices: "\u8BBE\u5907",
      usage: "\u7528\u91CF\u7EDF\u8BA1",
      usagePlatform: "Spark \u7D2F\u8BA1\uFF08\u6574\u673A\uFF09",
      usageMine: "\u6211\u7684\u4F7F\u7528",
      genTokens: "\u751F\u6210 tokens",
      cacheHit: "\u524D\u7F00\u7F13\u5B58\u547D\u4E2D",
      inFlight: "\u8FDB\u884C\u4E2D",
      panelReads: "\u9762\u677F\u8BFB\u53D6",
      logins: "\u767B\u5F55\u6B21\u6570",
      lastLogin: "\u6700\u8FD1\u767B\u5F55",
      usageHint: "Token \u662F\u6574\u673A\u7D2F\u8BA1\uFF1A\u4F60\u7684 agent \u76F4\u8FDE\u5F15\u64CE\uFF0C\u6240\u4EE5\u5927\u5BB6\u5171\u4EAB\u3002\u4E0B\u9762\u201C\u6211\u7684\u4F7F\u7528\u201D\u53EA\u7EDF\u8BA1\u8FD9\u4E2A\u9762\u677F\u7684\u64CD\u4F5C\u3002",
      adminOnlyAction: "\u53EA\u6709\u7BA1\u7406\u5458\u80FD\u6267\u884C",
      gatewayAddress: "\u8BBF\u95EE\u5730\u5740",
      gatewayAdmin: "\u672C\u673A\u662F\u7BA1\u7406\u5458",
      gatewayGuest: "\u5DF2\u6388\u6743\u8BBF\u5BA2",
      gatewayUnpaired: "\u5C1A\u672A\u6388\u6743",
      deviceName: "\u672C\u673A\u540D\u79F0",
      revoke: "\u540A\u9500",
      auditLog: "\u6700\u8FD1\u6D3B\u52A8",
      ttlDays: "\u5929",
      deviceScope: "\u53EA\u8BFB",
      expires: "\u5230\u671F",
      lastSeen: "\u6700\u8FD1\u6D3B\u8DC3",
      adminOnly: "\u53EA\u6709\u7BA1\u7406\u5458\u7535\u8111\u80FD\u505A\u8FD9\u4E2A\u64CD\u4F5C",
      pluginVersion: "\u63D2\u4EF6\u7248\u672C",
      updateAvailable: "\u6709\u65B0\u7248\u672C",
      updateNow: "\u7ACB\u5373\u66F4\u65B0",
      updating: "\u66F4\u65B0\u4E2D\u2026",
      upToDate: "\u5DF2\u662F\u6700\u65B0",
      updateDone: "\u5DF2\u5B89\u88C5 \u2014\u2014 \u91CD\u542F DSH \u751F\u6548",
      checkUpdate: "\u68C0\u67E5\u66F4\u65B0",
      updateChannel: "\u5206\u53D1\u901A\u9053",
      rollbackTo: "\u56DE\u6EDA",
      mustUpgrade: "\u5FC5\u987B\u5347\u7EA7\u5230\u65B0\u7248\u672C",
      upgradeAvailable: "\u65B0\u7248\u672C v{version} \u53EF\u7528",
      restartApply: "\u5DF2\u5B89\u88C5\u65B0\u7248\u672C\uFF0C\u91CD\u542F DSH \u540E\u751F\u6548",
      mustUpgradeHint: "\u8FD9\u4E2A\u9762\u677F\u4F1A\u4E00\u76F4\u9501\u4F4F\uFF0C\u76F4\u5230\u66F4\u65B0\u5B89\u88C5\u5B8C\u6210\u5E76\u5B8C\u5168\u91CD\u542F DeepSeek Harness\u3002\u6B63\u5728\u8FD0\u884C\u7684\u4EFB\u52A1\u4E0D\u4F1A\u88AB\u6253\u65AD\uFF1B\u65B0\u4EE3\u7801\u5728\u4E0B\u6B21\u542F\u52A8\u751F\u6548\u3002",
      upgradeNow: "\u7ACB\u5373\u5347\u7EA7",
      upgradeInstalled: "\u5DF2\u5B89\u88C5\u66F4\u65B0",
      upgradeLocked: "\u91CD\u542F DeepSeek Harness \u540E\u89E3\u9501",
      upgradeFailed: "\u5347\u7EA7\u5931\u8D25",
      quitHintMac: "\u6309 \u2318Q \u5B8C\u5168\u9000\u51FA",
      quitHintWin: "\u5728\u53F3\u4E0B\u89D2\u901A\u77E5\u533A\u57DF\u53F3\u952E DeepSeek Harness \u56FE\u6807 \u2192 \u9000\u51FA\uFF08Quit\uFF09",
      badgeUpdate: "\u53EF\u5347\u7EA7",
      signIn: "\u767B\u5F55",
      signUp: "\u7533\u8BF7\u8D26\u53F7",
      username: "\u7528\u6237\u540D",
      password: "\u5BC6\u7801",
      signedInAs: "\u5F53\u524D\u8D26\u53F7",
      signOut: "\u9000\u51FA\u767B\u5F55",
      loginFailed: "\u767B\u5F55\u5931\u8D25",
      account: "\u8D26\u53F7",
      signedInDevices: "\u5DF2\u767B\u5F55\u8BBE\u5907",
      noSessions: "\u5F53\u524D\u6CA1\u6709\u6D3B\u52A8\u4F1A\u8BDD",
      kickOff: "\u8E22\u4E0B\u7EBF",
      createAdmin: "\u521B\u5EFA\u7BA1\u7406\u5458\u8D26\u53F7",
      feedback: "\u53CD\u9988\u95EE\u9898",
      signInHint: "\u767B\u5F55\uFF0C\u6216\u7533\u8BF7\u8D26\u53F7\u7B49\u7BA1\u7406\u5458\u5BA1\u6838",
      memberAccountHint: "\u8D26\u53F7\u7531\u7BA1\u7406\u5458\u5BA1\u6838\u901A\u8FC7\u540E\u5373\u53EF\u767B\u5F55\uFF1B\u5FD8\u8BB0\u5BC6\u7801\u53EF\u8BA9\u7BA1\u7406\u5458\u91CD\u7F6E\u3002",
      pendingNote: "\u6CE8\u518C\u5DF2\u63D0\u4EA4\uFF0C\u7BA1\u7406\u5458\u5BA1\u6838\u901A\u8FC7\u540E\u7528\u540C\u4E00\u8D26\u53F7\u5BC6\u7801\u767B\u5F55\u5373\u53EF\u3002",
      pendingList: "\u5F85\u5BA1\u6838",
      noPending: "\u6CA1\u6709\u5F85\u5BA1\u6838\u7684\u8D26\u53F7",
      approve: "\u901A\u8FC7",
      reject: "\u62D2\u7EDD",
      tokensMine: "\u6211\u7684 token",
      tokensNeedLogin: "\u767B\u5F55\u8D26\u53F7\u540E\u7EDF\u8BA1\uFF1B\u53EA\u7EDF\u8BA1\u7ECF\u8FC7\u7F51\u5173\u7684\u8BF7\u6C42\u3002",
      requests: "\u8BF7\u6C42",
      sites: "\u516C\u53F8\u7F51\u7AD9",
      sitesHint: "\u70B9\u51FB\u7528\u7CFB\u7EDF\u9ED8\u8BA4\u6D4F\u89C8\u5668\u6253\u5F00\u3002",
      trendShow: "7 \u5929\u8D70\u52BF",
      trendHide: "\u6536\u8D77\u8D70\u52BF",
      trendTitle: "\u6700\u8FD1 7 \u5929\u6BCF\u5929\u7684 tokens",
      sitesEmpty: "\u8FD8\u6CA1\u6709\u7F51\u7AD9\u5361\u7247\uFF1B\u7BA1\u7406\u5458\u53EF\u5728\u4E0B\u9762\u6DFB\u52A0\u7B2C\u4E00\u5F20\u3002",
      sitesAdmin: "\u7EF4\u62A4\u7F51\u7AD9\u5361\u7247",
      siteName: "\u540D\u79F0",
      siteUrl: "\u7F51\u5740",
      siteAdd: "\u6DFB\u52A0\u5361\u7247",
      siteSave: "\u4FDD\u5B58\u5361\u7247",
      siteEdit: "\u7F16\u8F91",
      deleteSite: "\u5220\u9664",
      capTabOverview: "\u6982\u89C8",
      capTabTodos: "\u5F85\u529E\uFF08tab\uFF09",
      capTabProjects: "\u9879\u76EE\uFF08tab\uFF09",
      capTodosViewAll: "\u56E2\u961F\u5168\u90E8\u5F85\u529E\uFF08\u67E5\u770B\u4E0E\u7BA1\u7406\uFF09",
      capTabAgents: "\u5199\u5165 Agent\uFF08tab\uFF09",
      resetPasswordPlaceholder: "\u65B0\u5BC6\u7801\uFF08\u81F3\u5C11 8 \u4F4D\uFF09",
      resetPasswordSave: "\u4FDD\u5B58\u65B0\u5BC6\u7801",
      usersSecPeople: "\u4EBA\u5458\u4E0E\u6388\u6743",
      usersColUser: "\u6210\u5458",
      usersColRole: "\u89D2\u8272",
      usersColProjects: "\u9879\u76EE\u6743\u9650",
      usersColMenus: "\u83DC\u5355\u6743\u9650",
      usersColUsage: "\u7528\u91CF",
      usersColActions: "\u64CD\u4F5C",
      usersShowDisabled: "\u663E\u793A\u5DF2\u505C\u7528",
      usersAdminAll: "\u5168\u90E8\uFF08\u7BA1\u7406\u5458\uFF09",
      usersPickerHint: "\u52FE\u9009\u5373\u62E5\u6709\u8BE5\u83DC\u5355\u4E0B\u5168\u90E8\u529F\u80FD\u4E0E\u4FE1\u606F\uFF1B\u53D6\u6D88\u52FE\u9009\u5373\u6574\u4F53\u6536\u56DE",
      usersPickerProjects: "\u9879\u76EE\u6743\u9650",
      usersPickerMenus: "\u83DC\u5355\u6743\u9650",
      usersSystemFunctions: "\u7CFB\u7EDF\u529F\u80FD\uFF1A\u5F85\u529E\uFF08\u5168\u5458\u9ED8\u8BA4\uFF0C\u4E0D\u53C2\u4E0E\u6388\u6743\uFF0C\u53EA\u6309\u6570\u636E\u57DF\u9650\u5B9A\u53EF\u89C1\u8303\u56F4\uFF09",
      usersSecSystem: "\u8BBE\u5907\u4E0E\u7CFB\u7EDF",
      usersSearchPlaceholder: "\u6309\u7528\u6237\u540D\u6216\u5C97\u4F4D\u5907\u6CE8\u641C\u7D22\u2026",
      usersMoreActions: "\u66F4\u591A",
      usersDeleteConfirm: "\u786E\u8BA4\u5220\u9664\uFF1F",
      usersNoMatches: "\u6CA1\u6709\u5339\u914D\u7684\u6210\u5458\u3002",
      usersAddChip: "+ \u6DFB\u52A0",
      sendToAi: "\u4EA4\u7ED9 AI",
      sendToAiCopied: "\u4E0A\u4E0B\u6587\u5DF2\u590D\u5236\uFF0C\u53EF\u7C98\u8D34\u5230\u5BF9\u8BDD\u6846\u7EE7\u7EED\u5904\u7406",
      commentsTitle: "\u8FDB\u5EA6\u8BC4\u8BBA",
      commentPlaceholder: "\u8F93\u5165\u8FDB\u5EA6\u8BC4\u8BBA\uFF0C\u56DE\u8F66\u53D1\u9001\u2026",
      commentSend: "\u53D1\u9001",
      commentEmpty: "\u6682\u65E0\u8BC4\u8BBA\u3002",
      feishuNotifyTitle: "\u98DE\u4E66\u7FA4 Webhook \u901A\u77E5\uFF08\u5168\u5C40\u9ED8\u8BA4\uFF09",
      feishuNotifyHint: "\u65B0\u5EFA\u5F85\u529E\u3001\u8F6C\u4EA4\u3001\u5B8C\u7ED3\u56DE\u6267\u53CA\u9879\u76EE\u65B0\u9700\u6C42/Bug \u81EA\u52A8\u5F02\u6B65\u901A\u77E5\uFF08\u8D85\u65F6 \u22645s \u4E0D\u963B\u585E\u4E1A\u52A1\uFF09\uFF1B\u5B8C\u6574 Webhook \u6C38\u4E0D\u56DE\u663E\u3002",
      feishuWebhookUrl: "\u98DE\u4E66\u7FA4 Webhook \u5730\u5740\uFF08\u7559\u7A7A\u4FDD\u7559\u539F\u503C\uFF09",
      feishuSecret: "\u7B7E\u540D\u5BC6\u94A5 secret\uFF08\u9009\u586B\uFF09",
      feishuEnabled: "\u542F\u7528\u901A\u77E5",
      feishuSave: "\u4FDD\u5B58\u901A\u77E5\u914D\u7F6E",
      feishuTest: "\u53D1\u9001\u6D4B\u8BD5\u6D88\u606F",
      feishuClear: "\u6E05\u9664",
      feishuConfigured: "\u5DF2\u914D\u7F6E",
      feishuNotConfigured: "\u672A\u914D\u7F6E",
      feishuSaved: "\u901A\u77E5\u914D\u7F6E\u5DF2\u4FDD\u5B58",
      feishuTestOk: "\u5DF2\u5411\u98DE\u4E66\u7FA4\u53D1\u9001\u6D4B\u8BD5\u6D88\u606F",
      feishuProjectOverride: "\u9879\u76EE\u72EC\u7ACB\u98DE\u4E66 Webhook\uFF08\u9009\u586B\uFF0C\u4F18\u5148\u4E8E\u5168\u5C40\u7FA4\uFF09",
      todoNew: "+ \u65B0\u5EFA\u5F85\u529E",
      todoEdit: "\u7F16\u8F91",
      todoSave: "\u4FDD\u5B58\u4FEE\u6539",
      todoCreate: "\u521B\u5EFA\u5F85\u529E",
      todoEmpty: "\u5F53\u524D\u89C6\u56FE\u4E0B\u6CA1\u6709\u5F85\u529E\u3002",
      todoScopeMine: "\u6307\u6D3E\u7ED9\u6211",
      todoScopeCreated: "\u6211\u53D1\u8D77\u7684",
      todoScopeAll: "\u56E2\u961F\u5168\u90E8",
      todoStatusOpen: "\u5F85\u5904\u7406",
      todoStatusInProgress: "\u8FDB\u884C\u4E2D",
      todoStatusDone: "\u5DF2\u5B8C\u6210",
      todoFilterOpen: "\u672A\u5B8C\u6210",
      todoFilterDone: "\u5DF2\u5B8C\u6210",
      todoFilterAll: "\u5168\u90E8",
      todoPriority: "\u4F18\u5148\u7EA7",
      todoPriorityHigh: "\u9AD8",
      todoPriorityNormal: "\u666E\u901A",
      todoPriorityLow: "\u4F4E",
      todoTitle: "\u6807\u9898",
      todoDescription: "\u8BE6\u7EC6\u8BF4\u660E\uFF08\u9009\u586B\uFF09",
      todoAssignee: "\u8D1F\u8D23\u4EBA",
      todoCreator: "\u521B\u5EFA\u4EBA",
      todoDueDate: "\u622A\u6B62\u65E5\u671F\uFF08\u9009\u586B\uFF09",
      todoOverdue: "\u5DF2\u903E\u671F",
      todoStart: "\u5F00\u59CB",
      todoComplete: "\u5B8C\u6210",
      todoReopen: "\u91CD\u5F00",
      todoReassign: "\u8F6C\u6D3E",
      todoDelete: "\u5220\u9664",
      todoDeleteConfirm: "\u786E\u8BA4\u5220\u9664",
      todoNoMembers: "\u6682\u65E0\u53EF\u6307\u6D3E\u7684\u5DF2\u6FC0\u6D3B\u6210\u5458\u3002",
      todoBadgeHint: "\u6761\u672A\u5B8C\u6210\u5F85\u529E",
      todoAiHint: "\u63D0\u793A\uFF1A\u4E5F\u53EF\u4EE5\u76F4\u63A5\u5728 DeepSeek Harness \u5BF9\u8BDD\u4E2D\u7528\u81EA\u7136\u8BED\u8A00\u6D3E\u53D1\u3001\u67E5\u8BE2\u6216\u5B8C\u6210\u5F85\u529E\uFF0CAI \u4F1A\u5148\u5C55\u793A\u9884\u89C8\u786E\u8BA4\u518D\u5199\u5165\u3002",
      accountNote: "\u5C97\u4F4D / \u522B\u540D",
      accountNotePlaceholder: "\u5982\uFF1AA5\u4ED3\u957F / \u8001\u6C6A",
      accountNoteSave: "\u4FDD\u5B58",
      orgsAndProjects: "\u7EC4\u7EC7\u4E0E\u9879\u76EE",
      orgsAndProjectsHint: "\u666E\u901A\u6210\u5458\u53EA\u80FD\u770B\u5230\u88AB\u6388\u6743\u53C2\u4E0E\u7684\u9879\u76EE\u53CA\u540C\u9879\u76EE\u534F\u4F5C\u6210\u5458\uFF1B\u5728\u4E0A\u65B9\u8D26\u53F7\u884C\u70B9\u51FB\u9879\u76EE\u6807\u7B7E\u5373\u53EF\u6388\u6743\u6216\u64A4\u56DE\u3002",
      orgName: "\u7EC4\u7EC7\u540D\u79F0",
      orgAdd: "\u65B0\u589E\u7EC4\u7EC7",
      orgSave: "\u4FDD\u5B58\u7EC4\u7EC7",
      orgDelete: "\u5220\u9664",
      projectOrg: "\u6240\u5C5E\u7EC4\u7EC7",
      projectName: "\u9879\u76EE\u540D\u79F0",
      projectAliases: "\u7B80\u79F0 / \u522B\u540D\uFF08\u9009\u586B\uFF09",
      projectAliasesHint: "\u7528\u9017\u53F7\u6216 / \u5206\u9694\uFF0C\u5982\uFF1A\u677E\u9F20\u5408\u80A5 / \u5408\u80A5\u4ED3",
      projectDesc: "\u9879\u76EE\u8BF4\u660E\uFF08\u9009\u586B\uFF09",
      projectAdd: "\u65B0\u589E\u9879\u76EE",
      projectSave: "\u4FDD\u5B58\u9879\u76EE",
      projectArchive: "\u5F52\u6863",
      projectActivate: "\u542F\u7528",
      projectArchived: "\u5DF2\u5F52\u6863",
      projectActive: "\u8FDB\u884C\u4E2D",
      authorizedProjects: "\u6388\u6743\u9879\u76EE",
      noProjects: "\u8FD8\u6CA1\u6709\u9879\u76EE\u3002",
      todoProject: "\u6240\u5C5E\u9879\u76EE",
      todoProjectAll: "\u5168\u90E8\u9879\u76EE",
      todoProjectNone: "\u672A\u5F52\u7C7B",
      todoNlPlaceholder: "\u4E00\u53E5\u8BDD\u6D3E\u6D3B\uFF08\u652F\u6301\u4E00\u6B21\u6D3E\u591A\u6761\uFF09\uFF0C\u4F8B\u5982\uFF1A\u4E09\u53EA\u677E\u9F20\u5408\u80A5\uFF0C\u8BA9\u8273\u7EA2\u660E\u5929\u524D\u6838\u5B8C 11 \u6708\u8D26\u5355\uFF0C\u9AD8\u4F18",
      todoNlParse: "AI \u89E3\u6790",
      todoNlParsing: "\u89E3\u6790\u4E2D\u2026",
      todoManualToggle: "\u624B\u52A8\u586B\u5199",
      todoDraftsTitle: "\u89E3\u6790\u9884\u89C8\uFF08\u53EF\u5FAE\u8C03\u540E\u786E\u8BA4\u53D1\u5E03\uFF09",
      todoDraftPublish: "\u786E\u8BA4\u53D1\u5E03",
      todoDraftPublishing: "\u53D1\u5E03\u4E2D\u2026",
      todoDraftClear: "\u6E05\u7A7A",
      todoDraftRemove: "\u5254\u9664",
      todoDraftsPublished: "\u5DF2\u53D1\u5E03\u5F85\u529E",
      todoDraftSelectAssignee: "\u8BF7\u9009\u62E9\u8D1F\u8D23\u4EBA\u2026",
      todoSwitchManual: "\u5207\u6362\u624B\u52A8\u586B\u5199",
      sidebarNewTodoTitle: "\u6536\u5230\u65B0\u7684\u56E2\u961F\u5F85\u529E",
      sidebarTransferTodoTitle: "\u6536\u5230\u5F85\u786E\u8BA4\u7684\u8F6C\u4EA4\u4EFB\u52A1",
      sidebarCompletedTodoTitle: "\u5F85\u529E\u5DF2\u5B8C\u6210\u5E76\u63D0\u4EA4\u56DE\u6267",
      sidebarOpenTodos: "\u67E5\u770B\u5F85\u529E",
      todoReplyAction: "\u56DE\u6267",
      todoReplyEdit: "\u8865\u5145\u56DE\u6267",
      todoReplyPlaceholder: "\u586B\u5199\u7ED3\u8BBA\u3001\u6570\u636E\u3001\u94FE\u63A5\u6216\u76F4\u63A5\u7C98\u8D34 Excel \u8868\u683C\uFF08100% \u539F\u6837\u7559\u6863\uFF0C\u22648000 \u5B57\uFF09\u2026",
      todoReplyContinue: "\u7A0D\u540E\u7EE7\u7EED",
      todoReplyComplete: "\u5B8C\u6210\u4EFB\u52A1",
      todoReplyRequireHint: "\u5B8C\u6210\u4EFB\u52A1\u524D\u987B\u81F3\u5C11\u586B\u5199\u56DE\u6267\u6587\u5B57\u6216\u4E0A\u4F20 1 \u4E2A\u9644\u4EF6\u3002",
      todoReplyLabel: "\u56DE\u6267",
      todoSummaryLabel: "\u6458\u8981",
      todoAttachments: "\u9644\u4EF6",
      todoUploadAttachment: "\u4E0A\u4F20\u9644\u4EF6",
      todoUploading: "\u4E0A\u4F20\u4E2D\u2026",
      todoDownload: "\u4E0B\u8F7D",
      todoRemoveAttachment: "\u5220\u9664",
      todoTransferAction: "\u8F6C\u4EA4",
      todoTransferTarget: "\u8F6C\u4EA4\u7ED9\u540C\u4E8B",
      todoTransferNote: "\u8F6C\u4EA4\u8BF4\u660E\uFF08\u9009\u586B\uFF09",
      todoTransferSend: "\u53D1\u8D77\u8F6C\u4EA4",
      todoTransferPending: "\u5F85\u786E\u8BA4\u63A5\u6536",
      todoTransferCancel: "\u64A4\u56DE\u8F6C\u4EA4",
      todoTransferIncomingTitle: "\u5F85\u4F60\u786E\u8BA4\u63A5\u6536\u7684\u8F6C\u4EA4\u4EFB\u52A1",
      todoTransferAccept: "\u786E\u8BA4\u63A5\u6536",
      todoTransferReject: "\u9000\u56DE\u8F6C\u4EA4",
      todoTransferRejectNote: "\u9000\u56DE\u539F\u56E0\uFF08\u9009\u586B\uFF09",
      todoTransferRejectedBy: "\u5DF2\u9000\u56DE\u8F6C\u4EA4",
      todoSyncedBadge: "\u5DF2\u540C\u6B65",
      todoDraftSelectProject: "\u8BF7\u9009\u62E9\u662F\u5426\u5173\u8054\u9879\u76EE\uFF08\u5FC5\u9009\uFF09\u2026",
      todoProjectUnlinkedOffice: "\u4E0D\u5173\u8054\uFF08\u666E\u901A\u529E\u516C\u4EFB\u52A1\uFF09",
      todoDraftProjectRequired: "\u8BF7\u786E\u8BA4\u662F\u5426\u5173\u8054\u9879\u76EE\uFF0C\u6216\u9009\u62E9\u300C\u4E0D\u5173\u8054\uFF08\u666E\u901A\u529E\u516C\u4EFB\u52A1\uFF09\u300D\u3002",
      projectsTitle: "\u6211\u7684\u9879\u76EE",
      projectsEmpty: "\u6682\u65E0\u5DF2\u6388\u6743\u7684\u9879\u76EE\u3002",
      projectUrl: "\u9879\u76EE\u76F4\u8FBE\u7F51\u5740\uFF08\u9009\u586B\uFF0Chttp/https\uFF09",
      projectOpenSite: "\u76F4\u8FBE\u7F51\u5740 \u2197",
      projectSubmitReq: "\u63D0\u9700\u6C42",
      projectSubmitBug: "\u62A5 Bug",
      projectViewInbox: "\u5F85\u5BA1\u6838\u961F\u5217",
      projectInboxTitle: "\u5F85\u5BA1\u6838\u9700\u6C42 / Bug \u4E0E\u5173\u8054\u5F85\u529E",
      projectInboxEmpty: "\u8BE5\u9879\u76EE\u6682\u65E0\u5F85\u5BA1\u6838\u9700\u6C42\u3001Bug \u6216\u5173\u8054\u5F85\u529E\u3002",
      projectPendingReqs: "\u5F85\u5BA1\u6838\u9700\u6C42",
      projectPendingBugs: "\u5F85\u5BA1\u6838 Bug",
      projectLinkedTodos: "\u5173\u8054\u5F85\u529E",
      projectItemKindReq: "\u9700\u6C42",
      projectItemKindBug: "Bug",
      projectItemTitle: "\u6807\u9898\uFF08\u9009\u586B\uFF0C\u7559\u7A7A\u81EA\u52A8\u53D6\u9996\u884C\uFF09",
      projectItemContent: "\u7528\u81EA\u7136\u8BED\u8A00\u63CF\u8FF0\u9700\u6C42\u573A\u666F\u6216 Bug \u73B0\u8C61\uFF0C\u53EF\u9644\u622A\u56FE/\u8868\u683C/\u65E5\u5FD7\u2026",
      projectItemSubmit: "\u63D0\u4EA4",
      projectItemStatusPending: "\u5F85\u5BA1\u6838",
      projectItemStatusAccepted: "\u5DF2\u91C7\u7EB3",
      projectItemStatusDone: "\u5DF2\u5B8C\u6210",
      projectItemStatusRejected: "\u5DF2\u9A73\u56DE",
      projectItemResolution: "\u5904\u7406\u7ED3\u679C / \u8BF4\u660E",
      projectTodoStageReady: "\u5F85\u5BA1\u6838",
      projectTodoStageWaiting: "\u5F85\u53CD\u9988",
      sidebarPendingInbox: "\u9879\u76EE\u5F85\u5BA1\u6838",
      mcpAccess: "MCP \u63A5\u5165\uFF08Antigravity / ZCode / Hermes / MiMo\uFF09",
      mcpAccessHint: "\u4F7F\u7528\u4E2A\u4EBA Bearer Token \u8BA9\u4EFB\u610F\u652F\u6301\u8FDC\u7A0B MCP \u7684 Agent \u76F4\u8FDE\u4F60\u88AB\u6388\u6743\u7684\u9879\u76EE\u4E0E\u5F85\u529E\uFF1B\u670D\u52A1\u7AEF\u4EC5\u5B58 SHA-256 \u54C8\u5E0C\uFF0C\u53EF\u968F\u65F6\u8F6E\u6362\u6216\u540A\u9500\u3002",
      mcpExpand: "\u5C55\u5F00 MCP \u63A5\u5165",
      mcpCollapse: "\u6536\u8D77",
      mcpEndpoint: "\u63A5\u5165\u5730\u5740",
      mcpTokenStatus: "\u4E2A\u4EBA Token",
      mcpTokenActive: "\u5DF2\u542F\u7528",
      mcpTokenNone: "\u672A\u751F\u6210",
      mcpTokenGenerate: "\u751F\u6210 Token",
      mcpTokenRotate: "\u8F6E\u6362 Token",
      mcpTokenRevoke: "\u540A\u9500",
      mcpTokenOnceWarn: "\u660E\u6587\u4EC5\u672C\u6B21\u5C55\u793A\uFF0C\u8BF7\u7ACB\u5373\u590D\u5236\u4FDD\u5B58\uFF1B\u5173\u95ED\u6216\u5237\u65B0\u540E\u65E0\u6CD5\u518D\u6B21\u67E5\u770B\u3002",
      mcpTokenIssued: "\u5DF2\u751F\u6210\u65B0 Token\uFF0C\u8BF7\u7ACB\u5373\u590D\u5236\u3002",
      mcpTokenRevoked: "Token \u5DF2\u540A\u9500\u3002",
      mcpCopyToken: "\u590D\u5236 Token",
      mcpCopyConfig: "\u590D\u5236\u914D\u7F6E\u793A\u4F8B",
      mcpCopied: "\u5DF2\u590D\u5236",
      mcpConfigSample: "\u6807\u51C6 MCP \u914D\u7F6E\u793A\u4F8B\uFF08\u5C06\u5360\u4F4D\u7B26\u66FF\u6362\u4E3A\u4F60\u7684\u4E2A\u4EBA Token\uFF09",
      capCardSites: "\u516C\u53F8\u7F51\u7AD9\u5361\u7247",
      capWriteAgents: "\u5199\u5165\u6309\u94AE",
      capMetrics: "\u673A\u5668\u6307\u6807",
      agentsAutoNote: "\u767B\u5F55\u540E\u5DF2\u81EA\u52A8\u5199\u5165\uFF0C\u5E76\u8BBE\u4E3A DSH \u7684\u9ED8\u8BA4\u6A21\u578B\u3002",
      previewEnter: "\u6210\u5458\u89C6\u89D2",
      previewExit: "\u9000\u51FA\u9884\u89C8",
      previewBadge: "\u9884\u89C8\uFF1A\u6210\u5458",
      previewHint: "\u7528\u666E\u901A\u6210\u5458\u7684\u6743\u9650\u6E32\u67D3\u672C\u9875\uFF0C\u65B9\u4FBF\u68C0\u67E5\u540C\u4E8B\u770B\u5230\u7684\u754C\u9762\u3002\u63A5\u53E3\u4ECD\u4EE5\u7BA1\u7406\u5458\u8EAB\u4EFD\u8BF7\u6C42\uFF0C\u6570\u636E\u662F\u771F\u5B9E\u6570\u636E\u3002\u518D\u70B9\u4E00\u6B21\u56DE\u5230\u7BA1\u7406\u5458\u89C6\u89D2\u3002",
      agentsPick: "\u9009\u4E00\u4E2A\u6A21\u578B\uFF0C\u5199\u5165 Agent",
      agentsPickHint: "\u4E00\u4E2A\u6A21\u578B\u4E00\u5F20\u5361\u7247\u3002\u9009\u6B63\u5728\u8FD0\u884C\u7684\u90A3\u4E2A\uFF0C\u4E00\u952E\u5199\u8FDB DSH\u3001ZCode\u3001Hermes \u548C MiMo\u3002",
      writeToAgent: "\u5199\u5165 Agent",
      switchFirst: "\u5148\u5728\u300C\u6A21\u578B\u300D\u9875\u5207\u6362\u5230\u8FD9\u4E2A\u6A21\u578B",
      noRunningModel: "\u73B0\u5728\u6CA1\u6709\u8FD0\u884C\u4E2D\u7684\u6A21\u578B\u3002\u5148\u5230\u300C\u6A21\u578B\u300D\u9875\u542F\u52A8\u4E00\u4E2A\uFF0C\u518D\u56DE\u6765\u5199\u5165\u3002",
      runningNow: "\u8FD0\u884C\u4E2D",
      notRunning: "\u672A\u8FD0\u884C",
      siteHefei: "\u4E09\u53EA\u677E\u9F20 \xB7 \u5408\u80A5",
      siteChangsha: "\u4E09\u53EA\u677E\u9F20 \xB7 \u957F\u6C99",
      back: "\u2190 \u8FD4\u56DE",
      usageAttribution: "token \u7EDF\u8BA1\u53EA\u8986\u76D6\u7ECF\u8FC7\u63D2\u4EF6\u7F51\u5173\u7684\u8BF7\u6C42\u3002",
      connecting: "\u6B63\u5728\u8FDE\u63A5\u6388\u6743\u7F51\u5173\u2026",
      retry: "\u91CD\u8BD5",
      restartApp: "\u91CD\u542F DSH",
      restartTitle: "\u73B0\u5728\u91CD\u542F DeepSeek Harness\uFF1F",
      restartWarn: "\u5E94\u7528\u4F1A\u7ACB\u523B\u5173\u95ED\uFF0C\u51E0\u79D2\u540E\u81EA\u52A8\u91CD\u65B0\u6253\u5F00\u3002\u6B63\u5728\u8FD0\u884C\u7684\u4EFB\u52A1\u4F1A\u88AB\u4E2D\u65AD\u3002",
      restartRunning: "\u5F53\u524D\u8FD8\u6709\u4EFB\u52A1\u5728\u8DD1\uFF0C\u4ECD\u7136\u91CD\u542F\u5417\uFF1F",
      restarting: "\u6B63\u5728\u91CD\u542F\u2026",
      restartConfirm: "\u7ACB\u5373\u91CD\u542F",
      structural: "\u7ED3\u6784",
      checkFailed: "\u68C0\u67E5\u66F4\u65B0\u5931\u8D25",
      feedbackSent: "\u53CD\u9988\u5DF2\u53D1\u9001",
      feedbackHint: "\u4F1A\u4E0A\u4F20\u7248\u672C\u53F7\u3001\u5E73\u53F0\u3001\u6700\u8FD1\u4E00\u6B21\u9519\u8BEF\u3001agent \u5199\u5165\u7ED3\u679C\u3001\u673A\u5668\u4E0A\u6240\u6709\u63D2\u4EF6\u526F\u672C\u548C\u80FD\u627E\u5230\u7684\u914D\u7F6E\u6587\u4EF6\u5185\u5BB9\uFF1B\u51ED\u636E\u4F1A\u5728\u4E0A\u4F20\u524D\u88AB\u62B9\u6389\u3002",
      feedbackList: "\u95EE\u9898\u53CD\u9988",
      noFeedback: "\u8FD8\u6CA1\u6709\u53CD\u9988",
      sendDiagnostics: "\u53D1\u9001\u8BCA\u65AD",
      feedbackTitle: "\u53CD\u9988\u95EE\u9898",
      feedbackPlaceholder: "\u53D1\u751F\u4E86\u4EC0\u4E48\uFF1F\uFF08\u53EF\u7559\u7A7A\uFF0C\u4F46\u5199\u4E86\u66F4\u5BB9\u6613\u5B9A\u4F4D\uFF09",
      feedbackSubmit: "\u63D0\u4EA4",
      confirmTitle: "\u8FD9\u662F\u5371\u9669\u64CD\u4F5C",
      confirmTypeName: "\u8BF7\u8F93\u5165\u540D\u79F0\u4EE5\u786E\u8BA4",
      confirmYes: "\u786E\u8BA4\u6267\u884C",
      confirmWorking: "\u6267\u884C\u4E2D\u2026",
      cancel: "\u53D6\u6D88",
      showPassword: "\u663E\u793A",
      hidePassword: "\u9690\u85CF",
      createAdminHint: "\u53EA\u6709\u7BA1\u7406\u5458\u80FD\u64CD\u4F5C\u3002\u65B0\u8D26\u53F7\u53EF\u4EE5\u7BA1\u7406\u9080\u8BF7\u7801\u548C\u5176\u4ED6\u8D26\u53F7\u3002",
      createdAdmin: "\u7BA1\u7406\u5458\u8D26\u53F7\u5DF2\u521B\u5EFA",
      accounts: "\u8D26\u53F7\u5217\u8868",
      role: "\u89D2\u8272",
      status: "\u72B6\u6001",
      disable: "\u7981\u7528",
      enable: "\u542F\u7528",
      resetPassword: "\u91CD\u7F6E\u5BC6\u7801",
      deleteAccount: "\u5220\u9664",
      changePassword: "\u4FEE\u6539\u5BC6\u7801",
      currentPassword: "\u5F53\u524D\u5BC6\u7801",
      newPassword: "\u65B0\u5BC6\u7801",
      passwordChanged: "\u5BC6\u7801\u5DF2\u4FEE\u6539",
      badgeRestart: "\u5F85\u91CD\u542F",
      rollbackDone: "\u5DF2\u56DE\u6EDA \u2014\u2014 \u91CD\u542F DSH \u751F\u6548",
      sourceTree: "\u5F53\u524D\u4ECE\u6E90\u7801\u76EE\u5F55\u8FD0\u884C\uFF0C\u81EA\u66F4\u65B0\u5DF2\u7981\u7528",
      tabDeploy: "\u90E8\u7F72",
      host: "\u4E3B\u673A",
      unreachable: "\u8FDE\u4E0D\u4E0A",
      reachable: "\u53EF\u8FDE",
      engines: "\u5F15\u64CE",
      enginesEmpty: "\u6CA1\u6709\u5F15\u64CE\u5BB9\u5668\u5728\u8DD1\u3002",
      endpoint: "\u63A5\u5165\u70B9",
      endpointEmpty: "\u6CA1\u6709\u6A21\u578B\u63A5\u53E3\u5728\u5E94\u7B54\u3002",
      via: "\u53D1\u73B0\u9014\u5F84",
      context: "\u4E0A\u4E0B\u6587",
      port: "\u7AEF\u53E3",
      version: "\u7248\u672C",
      agentsNow: "\u672C\u673A agent \u73B0\u72B6",
      agentEmpty: "\u672A\u914D\u7F6E",
      target: "\u76EE\u6807",
      targetURL: "agent \u5C06\u8C03\u7528\u7684 base URL",
      targetModel: "\u670D\u52A1\u7AEF\u6A21\u578B id",
      targetContext: "\u58F0\u660E\u7684\u4E0A\u4E0B\u6587\u7A97\u53E3",
      targetAlias: "\u663E\u793A\u540D\uFF08\u53EF\u9009\uFF09",
      preview: "\u9884\u6F14",
      write: "\u5199\u5165",
      rollback: "\u56DE\u6EDA",
      writing: "\u5199\u5165\u4E2D\u2026",
      result: "\u7ED3\u679C",
      entries: "\u6761\u76EE",
      residue: "\u6B8B\u7559",
      syntax: "\u8BED\u6CD5",
      ok: "\u6B63\u5E38",
      bad: "\u5F02\u5E38",
      skipped: "\u8DF3\u8FC7",
      benchRun: "\u8DD1 128K",
      benchRunning: "\u6D4B\u91CF\u4E2D\u2026 \u7EA6\u4E00\u5206\u949F",
      benchEmpty: "\u8FD8\u6CA1\u6D4B\u8FC7\u3002",
      benchHint: "\u6BCF\u6B21\u90FD\u7528\u5168\u65B0\u7684 128K \u63D0\u793A\uFF1A\u9884\u586B\u6570\u300C\u63D0\u793A\u8BCD tokens / \u9996\u5B57\u8017\u65F6\u300D\uFF0C\u89E3\u7801\u6570\u300C\u9996\u5B57\u4E4B\u540E\u6BCF\u79D2\u751F\u6210\u7684 tokens\u300D\u3002",
      prefill: "\u9884\u586B",
      decode: "\u89E3\u7801",
      promptTokens: "\u63D0\u793A\u8BCD tokens",
      requested: "\u76EE\u6807",
      history: "\u5386\u53F2",
      deployURL: "GitHub \u914D\u65B9\u94FE\u63A5",
      aiDeploy: "\u4EA4\u7ED9 AI \u90E8\u7F72\uFF08\u540E\u53F0\u9759\u9ED8\uFF09",
      aiHealth: "AI \u4F53\u68C0",
      aiHealthHint: "\u8BA9 DeepSeek \u68C0\u67E5 Spark \u7684\u5BB9\u5668\u3001\u7AEF\u53E3\u3001\u5185\u5B58\u3001GPU\u3001\u7F51\u5173\u4E0E agent \u914D\u7F6E\uFF1B\u53EA\u8BFB\uFF0C\u4E0D\u4FEE\u6539\u4EFB\u4F55\u4E1C\u897F\u3002",
      aiHealthRun: "\u5F00\u59CB\u4F53\u68C0",
      logsTitle: "\u8FD0\u884C\u65E5\u5FD7",
      logsHint: "\u6700\u8FD1 200 \u884C plugin.log\uFF1B\u51FA\u95EE\u9898\u65F6\u5148\u770B\u8FD9\u91CC\u3002",
      logsLoad: "\u5237\u65B0\u65E5\u5FD7",
      preflightOk: "\u9884\u68C0\u901A\u8FC7",
      preflightBlocked: "\u9884\u68C0\u963B\u585E",
      deployCheck: "\u53EA\u68C0\u67E5",
      deployStart: "\u90E8\u7F72",
      deployChecking: "\u6B63\u5728\u514B\u9686\u5E76\u8BFB\u53D6\u914D\u65B9\u2026",
      deployPlan: "\u914D\u65B9\u8BA1\u5212",
      deployStages: "\u9636\u6BB5",
      deployHint: "\u300C\u53EA\u68C0\u67E5\u300D\u53EA\u505A\u514B\u9686+\u540C\u6B65\uFF0C\u7EDD\u4E0D\u78B0\u6B63\u5728\u8DD1\u7684\u5F15\u64CE\uFF1B\u300C\u90E8\u7F72\u300D\u624D\u4F1A\u5728 spark \u4E0A\u771F\u6B63\u542F\u52A8\u5E76\u7B49\u5F85\u5B83\u5E94\u7B54\u3002",
      deployRunning: "\u90E8\u7F72\u4E2D\u2026",
      deployJobs: "\u90E8\u7F72\u4F5C\u4E1A",
      deployInProgress: "\u90E8\u7F72\u4E2D",
      noJob: "\u8FD8\u6CA1\u6709\u4ECE\u8FD9\u91CC\u53D1\u8D77\u8FC7\u90E8\u7F72\u3002",
      model: "\u6A21\u578B",
      image: "\u955C\u50CF",
      portHint: "\u7AEF\u53E3",
      modelsEmpty: "\u8FD9\u53F0 spark \u4E0A\u6CA1\u6709\u53EF\u7528\u7684\u6A21\u578B\u914D\u65B9\u3002",
      modelReady: "\u5C31\u7EEA",
      modelRunning: "\u8FD0\u884C\u4E2D",
      modelBlocked: "\u4E0D\u53EF\u7528",
      modelsHint: "\u6743\u91CD\u548C\u955C\u50CF\u90FD\u5DF2\u5728\u673A\u5668\u4E0A\uFF0C\u5207\u6362\u4E0D\u9700\u8981\u4E0B\u8F7D\u3002\u5207\u6362\u4F1A\u5148\u505C\u6389\u5360\u7528\u7AEF\u53E3\u7684\u90A3\u4E2A\u5F15\u64CE\u3002",
      switch: "\u5207\u6362",
      switchAsk: "\u786E\u8BA4\u5207\u6362\uFF1F",
      switching: "\u5207\u6362\u4E2D\u2026 \u4F1A\u505C\u6389\u5F53\u524D\u5F15\u64CE",
      weights: "\u6743\u91CD",
      addRecipe: "\u6DFB\u52A0\u914D\u65B9",
      addSmallRecipe: "\u6DFB\u52A0\u5C0F\u6A21\u578B\u914D\u65B9",
      update: "\u66F4\u65B0",
      updateRunning: "\u66F4\u65B0\u4E2D\u2026",
      updateBehind: "\u843D\u540E\u4E0A\u6E38 {{n}} \u4E2A\u63D0\u4EA4",
      updateCurrent: "\u5DF2\u4E0E\u4E0A\u6E38\u4E00\u81F4",
      updateRestart: "\u540C\u6B65\u540E\u91CD\u542F",
      metrics: "\u8D44\u6E90\u5360\u7528",
      memory: "\u5185\u5B58",
      disk: "\u78C1\u76D8",
      power: "\u529F\u8017",
      temperature: "\u6E29\u5EA6",
      vram: "\u663E\u5B58\uFF08\u5171\u4EAB\uFF09",
      perContainer: "\u5BB9\u5668\u78C1\u76D8",
      gpuUtil: "GPU",
      notReported: "\u8BFB\u4E0D\u5230",
      noMetrics: "\u8FD8\u6CA1\u6709\u4E3B\u673A\u6307\u6807",
      decodeRate: "\u89E3\u7801\u901F\u5EA6",
      idleCeiling: "\u5355\u6D41\u4E0A\u9650\uFF08\u7A7A\u95F2\uFF09",
      decoding: "\u6B63\u5728\u89E3\u7801",
      aggregate: "\u805A\u5408",
      streams: "\u8DEF",
      gpuUsage: "GPU \u5229\u7528\u7387",
      gpuTemp: "\u6E29\u5EA6",
      powerNow: "\u529F\u8017",
      systemDraw: "\u6574\u673A",
      energy24h: "\u4ECA\u65E5\u80FD\u8017",
      energy31d: "\u8FD1 31 \u5929\u80FD\u8017",
      memUsage: "\u5185\u5B58\u5360\u7528",
      diskUsage: "\u78C1\u76D8\u5360\u7528",
      ctxWindow: "\u4E0A\u4E0B\u6587",
      queueSlots: "\u5E76\u53D1\u69FD\u4F4D",
      queued: "\u6392\u961F",
      ttft: "\u9996\u5B57\u5EF6\u8FDF",
      ttftP95: "\u9996\u5B57 p95",
      tokensOut: "\u7D2F\u8BA1\u8F93\u51FA tokens",
      tokensIn: "\u7D2F\u8BA1\u8F93\u5165 tokens",
      perTokenEnergy: "\u6BCF\u8F93\u51FA token \u80FD\u8017",
      sourceSparkdash: "\u6570\u636E\u6765\u6E90\uFF1AsparkDash \u5FEB\u7167",
      sourceHost: "\u6570\u636E\u6765\u6E90\uFF1A\u5F15\u64CE\u8BA1\u6570\u5668\uFF08sparkDash \u672A\u5E94\u7B54\uFF09",
      oomRisk: "OOM \u98CE\u9669",
      throttleWarn: "\u964D\u9891",
      estimated: "\u4F30\u7B97",
      freeSpace: "\u53EF\u7528",
      addRecipeHint: "\u7C98\u8D34 GitHub \u914D\u65B9\u94FE\u63A5\uFF0C\u5148\u68C0\u67E5\u518D\u90E8\u7F72\u3002",
      check: "\u68C0\u67E5",
      deploy: "\u90E8\u7F72",
      capabilities: "\u80FD\u529B",
      capText: "\u6587\u672C",
      capImage: "\u56FE\u7247",
      capVideo: "\u89C6\u9891",
      capAudio: "\u97F3\u9891",
      capPdf: "PDF",
      capUnknown: "\u5F15\u64CE\u6CA1\u6709\u58F0\u660E",
      capFromEngine: "\u7531\u6A21\u578B\u81EA\u5DF1\u58F0\u660E\uFF0C\u4E0D\u9700\u8981\u4F60\u586B\u5199",
      remove: "\u5220\u9664",
      kept: "\u4FDD\u7559",
      removeAsk: "\u5220\u9664\u8FD9\u4E2A\u6A21\u578B\uFF1F",
      removePlanTitle: "\u5C06\u8981\u5220\u9664",
      removeConfirm: "\u786E\u8BA4\u5168\u90E8\u5220\u9664",
      removing: "\u5220\u9664\u4E2D\u2026",
      removeDone: "\u5DF2\u5220\u9664\u5E76\u9A8C\u8BC1",
      servicesEmpty: "\u8FD9\u53F0 spark \u4E0A\u6CA1\u6709\u53D1\u73B0\u5C0F\u6A21\u578B\u670D\u52A1\u3002",
      servicesHint: "OCR / ASR / \u5411\u91CF\u7B49\u975E\u5BF9\u8BDD\u670D\u52A1 \u2014\u2014 \u5728\u8FD9\u91CC\u542F\u52A8\u3001\u505C\u6B62\u6216\u5220\u9664\u3002",
      start: "\u542F\u52A8",
      stop: "\u505C\u6B62",
      stopped: "\u5DF2\u505C\u6B62",
      runningState: "\u8FD0\u884C\u4E2D",
      hostStale: "Host \u6A21\u5757\u662F {{host}}\uFF0C\u672C\u9875\u662F {{page}} \u2014\u2014 \u5B8C\u5168\u9000\u51FA\u518D\u6253\u5F00 DeepSeek Harness \u624D\u4F1A\u52A0\u8F7D\u65B0\u903B\u8F91\u3002"
    }
  };

  // src/client/ui.js
  var C = {
    text: "var(--dsw-alias-label-primary)",
    dim: "var(--dsw-alias-label-secondary)",
    tertiary: "var(--dsw-alias-label-tertiary)",
    dimmed: "var(--dsw-alias-label-dimmed)",
    line: "var(--dsw-alias-border-l1)",
    line2: "var(--dsw-alias-border-l2)",
    layer1: "var(--dsw-alias-bg-layer-1)",
    layer2: "var(--dsw-alias-bg-layer-2)",
    overlay: "var(--dsw-alias-bg-overlay)",
    brand: "var(--dsw-alias-brand-primary)",
    primaryFill: "var(--dsw-alias-button-primary-fill)",
    onPrimary: "var(--dsw-alias-label-primary-foreground)",
    hover: "var(--dsw-alias-interactive-bg-hover)",
    active: "var(--dsw-alias-interactive-bg-active)",
    mask: "var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.45))",
    blur: "var(--dsw-mask-blur, blur(2px))",
    shadow: "var(--dsw-shadow-lv3, 0 12px 32px rgba(0, 0, 0, 0.4))",
    mono: "var(--dsw-font-family-mono, ui-monospace, Menlo, monospace)",
    okc: "var(--dsw-alias-state-success-primary)",
    warn: "var(--dsw-alias-state-warn-primary)",
    bad: "var(--dsw-alias-state-error-primary)"
  };
  var PANEL_CSS = `
  .sd-btn:hover:not(:disabled), .sd-tab:hover { background: var(--dsw-alias-interactive-bg-hover); }
  .sd-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
  .sd-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .sd-btn-primary:hover:not(:disabled) { filter: brightness(1.07); }
  .sd-btn:focus-visible, .sd-input:focus-visible, .sd-tab:focus-visible, .sd-card-clickable:focus-visible {
    outline: 2px solid var(--dsw-alias-brand-primary);
    outline-offset: 1px;
  }
  .sd-card {
    transition: border-color 120ms ease, background-color 120ms ease;
  }
  .sd-card-clickable:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover) !important;
    border-color: var(--dsw-alias-label-tertiary) !important;
  }
  .sd-card-clickable:active:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-active) !important;
  }
  .sd-num { font-variant-numeric: tabular-nums; }
`;
  function ensurePanelCss() {
    if (typeof document === "undefined" || typeof document.getElementById !== "function" || !document.head) return;
    const existing = document.getElementById("spark-dash-css");
    if (existing) {
      if (existing.textContent !== PANEL_CSS) existing.textContent = PANEL_CSS;
      return;
    }
    const style = document.createElement("style");
    style.id = "spark-dash-css";
    style.textContent = PANEL_CSS;
    document.head.appendChild(style);
  }
  var S = {
    sheet: {
      position: "fixed",
      inset: 0,
      zIndex: 200,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: C.mask,
      backdropFilter: C.blur,
      pointerEvents: "auto"
    },
    card: {
      background: C.overlay,
      color: C.text,
      border: `1px solid ${C.line2}`,
      borderRadius: 12,
      boxShadow: C.shadow,
      width: "min(960px, calc(100vw - 40px))",
      height: "min(80vh, 800px)",
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
      fontFamily: "inherit",
      fontSize: 13,
      lineHeight: 1.6
    },
    head: { display: "flex", alignItems: "center", gap: 10, padding: "12px 16px", borderBottom: `1px solid ${C.line}` },
    tabs: { display: "flex", flexWrap: "wrap", gap: 2, padding: "8px 12px 0", borderBottom: `1px solid ${C.line}` },
    tab: (active) => ({
      font: "inherit",
      padding: "6px 10px",
      borderRadius: "6px 6px 0 0",
      border: "none",
      borderBottom: active ? `2px solid ${C.brand}` : "2px solid transparent",
      background: "transparent",
      color: active ? C.text : C.tertiary,
      cursor: "pointer",
      fontSize: 13
    }),
    body: { padding: "14px 16px 20px", overflow: "auto", flex: 1 },
    btn: {
      font: "inherit",
      fontSize: 12.5,
      padding: "4px 10px",
      borderRadius: 6,
      border: `1px solid ${C.line}`,
      background: "transparent",
      color: C.dim,
      cursor: "pointer"
    },
    // A filled action uses the pair the design system ships for exactly this:
    // fill + its matching foreground. The pairing is what makes it readable in
    // both themes — the tokens change together.
    primary: {
      font: "inherit",
      fontSize: 12.5,
      padding: "5px 12px",
      borderRadius: 6,
      border: "1px solid transparent",
      background: C.primaryFill,
      color: C.onPrimary,
      fontWeight: 500,
      cursor: "pointer"
    },
    danger: {
      font: "inherit",
      fontSize: 12.5,
      padding: "5px 12px",
      borderRadius: 6,
      border: `1px solid ${C.bad}`,
      background: "transparent",
      color: C.bad,
      fontWeight: 500,
      cursor: "pointer"
    },
    input: {
      font: "inherit",
      fontSize: 12.5,
      padding: "5px 8px",
      borderRadius: 6,
      border: `1px solid ${C.line}`,
      background: C.layer2,
      color: C.text,
      width: "100%",
      boxSizing: "border-box"
    },
    table: { width: "100%", borderCollapse: "collapse", fontSize: 12.5 },
    th: { textAlign: "left", padding: "6px 8px", color: C.tertiary, fontWeight: 500, fontSize: 11.5, borderBottom: `1px solid ${C.line}` },
    td: { padding: "7px 8px", borderBottom: `1px solid ${C.line}`, verticalAlign: "top" },
    pill: (tone) => ({
      display: "inline-block",
      padding: "0 6px",
      borderRadius: 99,
      fontSize: 11,
      lineHeight: "17px",
      color: tone ?? C.dim,
      background: C.layer2,
      border: `1px solid ${C.line2}`
    }),
    dot: (ok) => ({ display: "inline-block", width: 7, height: 7, borderRadius: 99, background: ok ? C.okc : C.bad }),
    row: { display: "flex", gap: 10, padding: "3px 0", alignItems: "baseline" },
    key: { minWidth: 92, flex: "none", color: C.tertiary, fontSize: 12 },
    mono: { fontFamily: C.mono, fontSize: 12, fontVariantNumeric: "tabular-nums" },
    dim: { color: C.dim, fontSize: 12 },
    err: { color: C.bad, fontSize: 12 },
    h: { fontWeight: 600, fontSize: 12.5, margin: "0 0 6px", color: C.text },
    field: { display: "flex", flexDirection: "column", gap: 3, marginBottom: 10, maxWidth: 620 },
    label: { color: C.tertiary, fontSize: 11.5 }
  };
  var sectionEl = (title, ...children) => h("section", { style: { marginBottom: 16 } }, h("div", { style: S.h }, title), ...children);
  var kvRows = (pairs) => h(
    "div",
    null,
    (pairs ?? []).filter(([, value]) => value !== null && value !== void 0 && value !== "").map(
      ([label, value]) => h("div", { key: label, style: S.row }, h("span", { style: S.key }, label), h("span", { style: S.mono }, String(value)))
    )
  );
  function Field({ label, value, onChange, type = "text" }) {
    return h(
      "label",
      { style: S.field },
      h("span", { style: S.label }, label),
      h("input", {
        type,
        value: value ?? "",
        onChange: (event) => onChange(event.target.value),
        className: "sd-input",
        style: S.input,
        spellCheck: false
      })
    );
  }
  var jobDot = (state) => ({
    ...S.dot(state !== "failed"),
    background: state === "running" ? C.warn : state === "done" ? C.okc : C.bad
  });
  var stages = (list, max = 160) => (list ?? []).map(
    (stage, index) => h(
      "div",
      { key: `${stage.name}-${index}`, style: S.row },
      h("span", { style: S.mono }, `${stage.ok ? "ok" : "FAIL"} ${stage.name}`),
      h("span", { style: S.dim }, String(stage.detail ?? "").slice(0, max))
    )
  );
  function PanelBoundary({ children, t: t2 }) {
    const Component = getReact()?.Component;
    if (!Component) return children;
    class Boundary extends Component {
      constructor(props) {
        super(props);
        this.state = { error: null };
      }
      static getDerivedStateFromError(error) {
        return { error };
      }
      render() {
        if (this.state.error) {
          return h(
            "div",
            {
              style: {
                position: "fixed",
                left: 16,
                bottom: 16,
                zIndex: 70,
                maxWidth: 560,
                padding: "10px 12px",
                borderRadius: 10,
                border: `1px solid ${C.bad}`,
                color: C.bad,
                background: C.overlay,
                font: "12px/1.5 ui-monospace, Menlo, monospace"
              }
            },
            `${t2 ? t2("error") : "Error"}: ${String(this.state.error?.message ?? this.state.error)}`
          );
        }
        return this.props.children;
      }
    }
    return h(Boundary, null, children);
  }
  var CARD_STYLE = {
    border: `1px solid ${C.line2}`,
    borderRadius: 10,
    padding: "10px 12px",
    background: C.layer1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: 6
  };
  function Card({
    title,
    label,
    badge,
    value,
    unit,
    description,
    sub,
    tone,
    large,
    accent,
    onClick,
    footer,
    children,
    style: extraStyle
  }) {
    const body = [];
    if (title || label || badge) {
      body.push(
        h(
          "div",
          {
            key: "h",
            style: {
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              minWidth: 0
            }
          },
          title ? h(
            "div",
            {
              style: {
                fontSize: 13,
                fontWeight: 600,
                lineHeight: 1.35,
                color: C.text,
                minWidth: 0,
                overflowWrap: "anywhere"
              }
            },
            title
          ) : label ? h(
            "div",
            {
              style: {
                fontSize: 11.5,
                fontWeight: 500,
                lineHeight: 1.35,
                color: C.dim,
                minWidth: 0,
                overflowWrap: "anywhere"
              }
            },
            label
          ) : h("span", null),
          badge ? h("div", { style: { flex: "none", display: "inline-flex", alignItems: "center", gap: 4 } }, badge) : null
        )
      );
    }
    if (value !== void 0 && value !== null) {
      body.push(
        h(
          "div",
          {
            key: "v",
            className: "sd-num",
            style: {
              fontSize: large ? 20 : 16,
              fontWeight: 600,
              lineHeight: 1.25,
              color: tone ?? C.text,
              fontVariantNumeric: "tabular-nums",
              wordBreak: "break-all"
            }
          },
          String(value),
          unit ? h("span", { style: { fontSize: 11, fontWeight: 400, color: C.dim, marginLeft: 4 } }, unit) : null
        )
      );
    }
    if (description) {
      body.push(
        h(
          "div",
          {
            key: "d",
            style: { fontSize: 12, lineHeight: 1.45, color: C.dim, overflowWrap: "anywhere" }
          },
          description
        )
      );
    }
    if (children) {
      body.push(h("div", { key: "c", style: { display: "flex", flexDirection: "column", gap: 6 } }, children));
    }
    if (sub || footer) {
      body.push(
        h(
          "div",
          {
            key: "f",
            style: {
              marginTop: "auto",
              paddingTop: 2,
              display: "flex",
              flexDirection: "column",
              gap: 6
            }
          },
          sub ? h("div", { style: { color: C.dim, fontSize: 11, lineHeight: 1.4, overflowWrap: "anywhere" } }, sub) : null,
          footer ? h("div", { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } }, footer) : null
        )
      );
    }
    const style = {
      ...CARD_STYLE,
      ...accent ? { borderColor: accent } : null,
      ...onClick ? { cursor: "pointer", textAlign: "left", font: "inherit", color: "inherit" } : null,
      ...extraStyle ?? null
    };
    const className = onClick ? "sd-card sd-card-clickable" : "sd-card";
    return onClick ? h("button", { type: "button", className, style, onClick }, body) : h("div", { className, style }, body);
  }
  var CARD_GRID = { display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 };
  var CardGrid = ({ children }) => h("div", { style: CARD_GRID }, children);
  function Kpi({ label, value, unit, sub, badge, percentage, tone }) {
    const hasBar = percentage != null && Number.isFinite(Number(percentage));
    return h(Card, {
      label,
      badge,
      value,
      unit,
      sub,
      tone,
      large: true,
      children: hasBar ? h(
        "div",
        { style: { height: 4, borderRadius: 99, background: C.layer2, margin: "2px 0", overflow: "hidden" } },
        h("div", {
          style: {
            width: `${Math.max(0, Math.min(100, Number(percentage)))}%`,
            height: "100%",
            background: tone ?? C.brand
          }
        })
      ) : null
    });
  }
  function DashboardPanel({ data, error, t: t2 }) {
    if (!data) return h("div", { style: S.dim }, error ? `${t2("error")}: ${error}` : t2("loading"));
    const gpu = data.gpu ?? {};
    const mem = data.memory ?? {};
    const energy = data.energy ?? {};
    const llm = data.llm ?? {};
    const disk = (data.storage ?? [])[0] ?? {};
    const gb2 = (mb) => typeof mb === "number" ? Math.round(mb / 1024 * 10) / 10 : null;
    const decode = llm.decodeActive ? llm.generationTps : llm.perStreamTps ?? llm.generationTps;
    const running = llm.requestsRunning ?? llm.slotsActive;
    const decodeSub = llm.decodeActive ? running > 0 ? `${t2("decoding")} \xB7 ${t2("aggregate")} ${running} ${t2("streams")}` : t2("decoding") : t2("idleCeiling");
    const tiles = [
      { label: t2("decodeRate"), value: decode ?? "\u2014", unit: "tok/s", sub: decodeSub, tone: llm.decodeActive ? C.okc : void 0 },
      { label: t2("gpuUsage"), value: gpu.usagePct ?? "\u2014", unit: "%", percentage: gpu.usagePct, sub: gpu.throttle ? `${t2("throttleWarn")}: ${gpu.throttle}` : void 0 },
      { label: t2("gpuTemp"), value: gpu.temperatureC ?? "\u2014", unit: "\xB0C", tone: gpu.temperatureC >= 85 ? C.bad : void 0, sub: data.cpu?.temperatureC != null ? `CPU ${data.cpu.temperatureC} \xB0C` : void 0 },
      { label: t2("powerNow"), value: gpu.powerW ?? "\u2014", unit: "W", sub: gpu.systemPowerW != null ? `${t2("systemDraw")} ${gpu.systemPowerW} W` : void 0 },
      {
        label: t2("energy24h"),
        value: energy.kwh24h != null ? energy.kwh24h.toFixed(2) : "\u2014",
        unit: "kWh",
        sub: [
          energy.watts30s != null ? `${Math.round(energy.watts30s)} W \xB7 30s` : null,
          energy.kwh31d != null ? `${t2("energy31d")} ${energy.kwh31d.toFixed(1)} kWh` : null,
          energy.estimated ? t2("estimated") : null
        ].filter(Boolean).join(" \xB7 ")
      },
      {
        label: t2("memUsage"),
        value: mem.percentage ?? "\u2014",
        unit: "%",
        percentage: mem.percentage,
        sub: `${gb2(mem.usedMb) ?? "\u2014"} / ${gb2(mem.totalMb) ?? "\u2014"} GB${mem.oomRisk ? ` \xB7 ${t2("oomRisk")} ${mem.oomRisk}` : ""}`
      },
      {
        label: t2("diskUsage"),
        value: disk.percentage ?? "\u2014",
        unit: "%",
        percentage: disk.percentage,
        sub: `${disk.usedGb ?? "\u2014"} / ${disk.totalGb ?? "\u2014"} GB`
      },
      {
        label: t2("ctxWindow"),
        value: llm.contextLength ? Math.round(llm.contextLength / 1024) : "\u2014",
        unit: "K",
        sub: llm.modelId ?? "\u2014"
      }
    ];
    return h(
      "div",
      null,
      h(
        CardGrid,
        null,
        tiles.map((tile) => h(Kpi, { key: tile.label, ...tile }))
      ),
      h(
        "div",
        { style: { marginTop: 10 } },
        kvRows([
          [t2("queueSlots"), `${llm.slotsActive ?? "\u2014"} / ${llm.slotsTotal ?? "\u2014"}${llm.requestsWaiting != null ? ` \xB7 ${llm.queued} ${llm.requestsWaiting}` : ""}`],
          [t2("ttft"), llm.ttftSeconds != null ? `${llm.ttftSeconds.toFixed(2)} s` : null],
          [t2("ttftP95"), llm.ttftP95Seconds != null ? `${llm.ttftP95Seconds.toFixed(1)} s` : null],
          [t2("tokensOut"), llm.totalOutputTokens != null ? llm.totalOutputTokens.toLocaleString() : null],
          [t2("tokensIn"), llm.totalPromptTokens != null ? llm.totalPromptTokens.toLocaleString() : null],
          [t2("perTokenEnergy"), energy.whPerOutputToken24h != null ? `${(energy.whPerOutputToken24h * 1e3).toFixed(2)} mWh/token` : null],
          ["engine", llm.engineVersion ?? null]
        ])
      ),
      (data.containers ?? []).length > 0 ? h(
        "div",
        { style: { marginTop: 10 } },
        h("div", { style: S.h }, t2("perContainer")),
        h(
          "table",
          { style: S.table },
          h(
            "tbody",
            null,
            data.containers.slice(0, 8).map(
              (container) => h(
                "tr",
                { key: container.name },
                h("td", { style: S.td }, h("span", { style: S.mono }, container.name)),
                h("td", { style: S.td }, h("span", { style: S.dim }, `${container.size ?? "\u2014"}${container.imageSize ? ` \xB7 image ${container.imageSize}` : ""}`))
              )
            )
          )
        )
      ) : null,
      h("div", { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, data.source === "sparkdash" ? t2("sourceSparkdash") : t2("sourceHost"))
    );
  }
  function CapBadges({ modalities, t: t2 }) {
    if (!modalities) return null;
    const order = [["image", t2("capImage")], ["video", t2("capVideo")], ["audio", t2("capAudio")], ["pdf", t2("capPdf")]];
    const on = order.filter(([key]) => modalities[key]);
    return h(
      "span",
      { style: { display: "inline-flex", gap: 4, marginLeft: 6, flexWrap: "wrap" } },
      h("span", { style: S.pill(C.dim) }, t2("capText")),
      ...on.map(([key, label]) => h("span", { key, style: S.pill(C.brand) }, label))
    );
  }
  function ModelRows({ models, t: t2, switchAsk, setSwitchAsk, busy, onSwitch, delAsk, onDelete, capsOf, onUpdate, updateBusy }) {
    return h(
      "table",
      { style: S.table },
      h("thead", null, h("tr", null, [t2("model"), t2("portHint"), t2("context"), t2("weights"), ""].map((label) => h("th", { key: label, style: S.th }, label)))),
      h(
        "tbody",
        null,
        models.map((model) => {
          const deployJob = model.deployJob ?? null;
          const jobRunning = deployJob?.state === "running";
          const tone = jobRunning ? C.warn : model.running ? C.okc : model.ready ? C.dim : C.bad;
          const label = jobRunning ? t2("deployInProgress") : model.running ? t2("modelRunning") : model.ready ? t2("modelReady") : t2("modelBlocked");
          const caps = capsOf ? capsOf(model) : null;
          return h(
            "tr",
            { key: model.id },
            h(
              "td",
              { style: S.td },
              h("div", { style: S.mono }, model.servedModelName || model.id, caps ? h(CapBadges, { modalities: caps, t: t2 }) : null),
              h(
                "div",
                { style: { ...S.dim, fontSize: 11 } },
                `${model.containerName || "\u2014"} \xB7 ${model.image || "\u2014"}${model.blocker ? ` \xB7 ${model.blocker}` : ""}`
              )
            ),
            h("td", { style: S.td }, h("span", { style: S.mono }, String(model.port ?? "\u2014"))),
            h("td", { style: S.td }, h("span", { style: S.mono }, model.contextLength ? kb(model.contextLength) : "\u2014")),
            h("td", { style: S.td }, h("span", { style: S.mono }, model.weightsSize || "\u2014")),
            h(
              "td",
              { style: { ...S.td, whiteSpace: "nowrap" } },
              h("span", { style: { ...S.pill(tone), marginRight: 8 } }, label),
              model.ready && !model.running ? h(
                "button",
                {
                  type: "button",
                  style: { ...S.btn, marginRight: 6 },
                  disabled: busy,
                  onClick: () => switchAsk === model.id ? void onSwitch(model) : setSwitchAsk(model.id)
                },
                switchAsk === model.id ? t2("switchAsk") : t2("switch")
              ) : null,
              h(
                "button",
                {
                  type: "button",
                  style: { ...S.btn, marginRight: 6 },
                  disabled: busy || jobRunning,
                  onClick: () => void onUpdate(model, false)
                },
                updateBusy === model.id ? t2("updateRunning") : t2("update")
              ),
              h(
                "button",
                {
                  type: "button",
                  style: S.btn,
                  disabled: busy || jobRunning,
                  onClick: () => void onDelete(model)
                },
                delAsk === model.id ? t2("removeAsk") : t2("remove")
              )
            )
          );
        })
      )
    );
  }
  function PasswordField(props) {
    const t2 = props?.t ?? ((key) => key);
    const styles = props?.styles ?? S;
    const [visible, setVisible] = useState(false);
    return h(
      "label",
      { style: styles.field },
      h("span", { style: styles.label }, props.label),
      h(
        "div",
        { style: { display: "flex", gap: 6, alignItems: "center" } },
        h("input", {
          type: visible ? "text" : "password",
          value: props.value ?? "",
          onChange: (event) => props.onChange(event.target.value),
          className: "sd-input",
          style: { ...styles.input, flex: 1, minWidth: 0 },
          spellCheck: false,
          autoComplete: "off"
        }),
        h(
          "button",
          {
            type: "button",
            style: { ...styles.btn, whiteSpace: "nowrap", padding: "2px 8px" },
            onClick: (event) => {
              event.preventDefault();
              setVisible(!visible);
            },
            title: visible ? t2("hidePassword") : t2("showPassword")
          },
          visible ? t2("hidePassword") : t2("showPassword")
        )
      )
    );
  }

  // src/client/poll.js
  var later = (fn, ms) => typeof window !== "undefined" && typeof window.setTimeout === "function" ? window.setTimeout(fn, ms) : setTimeout(fn, ms);
  var cancel = (id) => typeof window !== "undefined" && typeof window.clearTimeout === "function" ? window.clearTimeout(id) : clearTimeout(id);
  var pageHidden = () => typeof document !== "undefined" && document.hidden === true;
  var bg = (id) => {
    if (id && typeof id.unref === "function") id.unref();
    return id;
  };
  function pollDashboard({ load, everyMs = 2e3, slowMs = 1500, maxMs = 3e4, hidden = pageHidden }) {
    let stopped = false;
    let timer = null;
    let gap = everyMs;
    const tick = async () => {
      if (stopped) return;
      if (!hidden()) {
        const started = Date.now();
        try {
          await load();
        } catch {
        }
        const took = Date.now() - started;
        gap = took > slowMs ? Math.min(maxMs, Math.max(everyMs, took * 3)) : everyMs;
      }
      if (!stopped) timer = bg(later(tick, gap));
    };
    timer = bg(later(tick, 0));
    return () => {
      stopped = true;
      if (timer) cancel(timer);
    };
  }

  // shared/menus.json
  var menus_default = {
    version: 1,
    comment: "Single source of truth for the menu vocabulary (0.50.0). Read by gateway/config.py at runtime and inlined into the client bundle at build time. Adding a menu means editing this file only; both sides pick it up. `ops` lists the gateway read operations the menu opens, `roles` is used only by the panel's offline role fallback on an unpaired machine.",
    menus: [
      {
        id: "menu.overview",
        labelKey: "tabOverview",
        domain: "overview",
        ops: ["metrics", "dashboard"],
        roles: ["member", "admin"]
      },
      {
        id: "menu.aiagent",
        labelKey: "tabAiAgent",
        domain: "aiagent",
        ops: [],
        roles: ["member", "admin"]
      },
      {
        id: "menu.models",
        labelKey: "tabModels",
        domain: "models",
        ops: ["models"],
        roles: ["admin"]
      }
    ],
    systemFunctions: ["todos", "account"],
    systemFunctionsComment: "System functions (0.52.0): every signed-in account has them, so they are never granted and never revoked. `todos` = \u5F85\u529E collaboration; `account` = the personal centre (profile, own token usage, own MCP token). A system function decides which DATA it may see through `domain` rules, not through a grant.",
    generalDomain: {
      id: "org",
      visibility: "personal",
      comment: "The general domain has no menu behind it. It is readable/manageable only by the people a todo concerns (creator, assignee, transfer target) and the admin \u2014 otherwise `everyone has \u5F85\u529E` would mean `everyone reads every unclassified task`. This is the ONE documented exception to `domain = permission`."
    },
    projectMenuPrefix: "project:",
    defaultMenus: []
  };

  // src/client/permissions.js
  var PROJECT_PREFIX = menus_default.projectMenuPrefix || "project:";
  var MENUS = menus_default.menus;
  var MENU_IDS = MENUS.map((entry) => entry.id);
  var PERMISSIONS = {
    ...Object.fromEntries(MENUS.map((entry) => [entry.id, entry.roles ?? []])),
    "menu.users": ["admin"]
  };
  var menuLabelKey = (menu) => MENUS.find((entry) => entry.id === menu)?.labelKey ?? null;
  var permits = (viewer, need) => {
    if (!need) return true;
    if (need === "tab.todos") return true;
    if (need === "menu.users") return Boolean(viewer?.admin) && !viewer?.member;
    const menus = viewer?.menus;
    if (Array.isArray(menus)) {
      if (menus.includes("*") || menus.includes(need)) return true;
      if (need.startsWith(PROJECT_PREFIX) && Array.isArray(viewer?.projects)) {
        return viewer.projects.map(Number).includes(Number(need.slice(PROJECT_PREFIX.length)));
      }
      return false;
    }
    if (!viewer?.roleFallback) return false;
    return (PERMISSIONS[need] ?? []).some((role) => (viewer?.roles ?? []).includes(role));
  };

  // src/client/state.js
  var initialState = {
    /** `/api/gateway` answer: this machine is the owner's, a member's, or unpaired. */
    gateway: { data: null, error: null },
    /** The machine: `/api/status`, whose host answered, and the write form seed. */
    status: { row: null, busy: false, error: null },
    /** Live dashboard (/api/dashboard), polled at sparkDash's collection cadence. */
    dashboard: { data: null, error: null },
    /** Recipes and the jobs that switch, update or remove them. */
    models: {
      rows: [],
      busy: false,
      error: null,
      debug: null,
      switchAsk: null,
      switchJob: null,
      updateJob: null,
      delAsk: null,
      delPlan: null,
      delJob: null
    },
    /** Company site cards: one list on the gateway, editable by the owner (REQ-005). */
    sites: { rows: [], busy: false, error: null, form: { key: "", name: "", url: "" }, note: null },
    /** Team todos (REQ-015, REQ-017): single-assignee tasks backed by gateway SQLite. */
    todos: {
      rows: [],
      incomingTransfers: [],
      members: [],
      directory: [],
      projects: [],
      summary: {
        myOpenCount: 0,
        myOverdueCount: 0,
        incomingTransferCount: 0,
        myBadgeCount: 0,
        adminPendingInboxCount: 0,
        myOpenIds: [],
        incomingTransferIds: [],
        incomingTransfers: [],
        myCreatedDoneIds: [],
        myCreatedDoneTop: [],
        topOpen: [],
        createdOpenCount: 0,
        totalOpenCount: null,
        canViewAll: false,
        username: null
      },
      scope: "mine",
      status: "open",
      projectFilter: "",
      busy: false,
      saving: false,
      error: null,
      note: null,
      composerOpen: false,
      form: { id: null, title: "", description: "", assignee: "", project_id: "", priority: "normal", due_date: "" },
      // REQ-019: in-panel natural-language one-liner dispatch
      nlText: "",
      nlBusy: false,
      nlError: null,
      drafts: [],
      publishingDrafts: false
    },
    /** Small services (OCR, gateways) and the notes their actions return. */
    services: { rows: [], busy: null, error: null, note: null },
    /** Writing the endpoint into the local agents. */
    agents: { form: { baseURL: "", modelId: "", context: 262144, alias: "" }, result: null, busy: null, caps: null },
    /** Deploying a new recipe from a GitHub link. */
    deploy: { url: "", plan: null, planBusy: false, planKind: "llm", job: null, jobBusy: false },
    /** Silent AI task state (deploy/update/health/service, REQ-041). */
    ai: { job: null },
    /** Runtime log tail (REQ-043). */
    logs: { lines: [] },
    /** The 128K benchmark and its history. */
    bench: { run: null, history: [], busy: false, error: null },
    /** Gateway usage: engine totals and this account's own numbers. */
    usage: { data: null, error: null },
    /** Admin: Feishu group webhook notification config (REQ-025, masked only). */
    notify: { data: { global: { enabled: false, configured: false, maskedUrl: "", hasSecret: false }, projects: {} }, busy: false, note: null },
    /** Account: session, login/register form, and the notes both produce. */
    auth: { session: null, mode: "login", form: { username: "", password: "" }, busy: false, error: null, note: null },
    /** Admin: pending approvals, the account list and signed-in devices. */
    accounts: {
      rows: [],
      sessions: [],
      form: { username: "", password: "" },
      note: null,
      pwForm: { current: "", next: "" },
      pwNote: null
    },
    /** Menu vocabulary for the per-account permission picker (0.50.0: one menu = one permission). */
    menus: { catalog: [], note: null },
    /** Organizations, projects, inbox items & admin management (REQ-017, REQ-023). */
    projects: {
      orgs: [],
      rows: [],
      visible: [],
      selectedId: null,
      inboxItems: [],
      linkedTodos: [],
      inboxBusy: false,
      submitting: false,
      orgForm: { id: "", name: "" },
      form: { id: "", org_id: "", name: "", aliases: "", description: "", url: "", status: "active" },
      note: null
    },
    /** Personal MCP token status & one-time reveal (REQ-018). */
    mcp: { active: false, prefix: "", createdAt: null, lastUsedAt: null, url: "https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp", revealedToken: null, busy: false, note: null },
    /** Feedback reports. */
    feedback: { list: [], open: false, text: "", busy: false, note: null },
    /** Plugin version and the update/rollback actions. */
    plugin: { info: null, busy: false, note: null },
    /** Shell state: which tab, which host, which dialog is open. */
    /** Page chrome: active tab, host choice, dialogs. `preview` is a dev-only role override. */
    ui: { tab: "overview", hostChoice: null, preview: null, restartOpen: false, restartRunning: 0, restartNote: null }
  };
  var clone = (value) => typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  function createStore(initial) {
    let slices = clone(initial);
    const listeners2 = /* @__PURE__ */ new Map();
    const channels = /* @__PURE__ */ new Map();
    const emit = (name) => {
      for (const fn of listeners2.get(name) ?? []) fn();
    };
    const subscribe2 = (name, fn) => {
      if (!listeners2.has(name)) listeners2.set(name, /* @__PURE__ */ new Set());
      listeners2.get(name).add(fn);
      return () => listeners2.get(name)?.delete(fn);
    };
    return {
      get: (name) => slices[name],
      /** Stable identity per slice, which `useSyncExternalStore` requires. */
      channel(name) {
        if (!channels.has(name)) channels.set(name, (fn) => subscribe2(name, fn));
        return channels.get(name);
      },
      set(name, patch) {
        const current = slices[name] ?? {};
        slices[name] = typeof patch === "function" ? patch(current) : { ...current, ...patch };
        emit(name);
      },
      replace(name, value) {
        slices[name] = value;
        emit(name);
      },
      /** Back to the initial state: one page, one store, and tests start clean. */
      reset() {
        slices = clone(initial);
        for (const name of listeners2.keys()) emit(name);
      }
    };
  }
  function savedPreview() {
    try {
      return localStorage.getItem("spark-dash.preview") === "member" ? "member" : null;
    } catch {
      return null;
    }
  }
  var store = createStore({ ...initialState, ui: { ...initialState.ui, preview: savedPreview() } });
  var useSlice = (name) => useSyncExternalStore(store.channel(name), () => store.get(name), () => store.get(name));

  // src/client/actions/shared.js
  var translate = (key) => key;
  var setTranslator = (fn) => {
    translate = typeof fn === "function" ? fn : (key) => key;
  };
  var t = (key) => translate(key);
  var post = (url, body) => api(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...body === void 0 ? null : { body: JSON.stringify(body) }
  });
  var message = (error) => error?.message ?? String(error);
  var hostChoice = () => store.get("ui").hostChoice;
  var resolvedHost = () => store.get("status").row?.host?.alias ?? hostChoice() ?? void 0;
  var query = (host) => host ? `?host=${encodeURIComponent(host)}` : "";

  // src/client/actions/aiTask.js
  var aiTaskActions = {
    /** REQ-038: silent background AI deploy; the Host creates a hidden Session. */
    async startAiTask(prompt, title, task = "deploy") {
      store.set("ai", { job: null });
      try {
        const res = await post("/spark-dash/api/ai/task", { prompt, title, task });
        if (res?.job) store.set("ai", { job: res.job });
        else store.set("deploy", { note: res?.error ?? "\u540E\u53F0\u4EFB\u52A1\u542F\u52A8\u5931\u8D25" });
      } catch (e) {
        store.set("deploy", { note: message(e) });
      }
    },
    async loadLogs(tail = 200) {
      try {
        const res = await api(`/spark-dash/api/logs?tail=${encodeURIComponent(tail)}`);
        if (res?.ok) store.set("logs", { lines: res.lines ?? [] });
      } catch {
      }
    },
    async pollAiTask(job) {
      try {
        const res = await api(`/spark-dash/api/ai/task/status?id=${encodeURIComponent(job.id)}`);
        if (res?.job) {
          if (res.job.state === "done" && job.state !== "done") void actions.loadModels();
          store.set("ai", { job: res.job });
        }
      } catch {
      }
    }
  };

  // src/client/actions/deployJobs.js
  var deployJobsActions = {
    async startDeployJob({ url, stopFirst, confirm = {} }) {
      store.set("deploy", { jobBusy: true, note: null });
      try {
        const res = await post("/spark-dash/api/deploy/job", { host: resolvedHost(), url, stopFirst, ...confirm });
        if (res?.job) store.set("deploy", { job: res.job });
        else store.set("deploy", { note: { tone: "bad", text: res?.error ?? "\u521B\u5EFA\u90E8\u7F72\u4F5C\u4E1A\u5931\u8D25" } });
      } catch (e) {
        store.set("deploy", { note: { tone: "bad", text: message(e) } });
      } finally {
        store.set("deploy", { jobBusy: false });
      }
    },
    async loadDeployJobs() {
      try {
        const res = await api("/spark-dash/api/deploy/jobs");
        if (res?.ok) store.set("deploy", { jobs: res.jobs ?? [] });
      } catch {
      }
    },
    async pollDeployJobStatus(id) {
      try {
        const res = await api(`/spark-dash/api/deploy/job?id=${encodeURIComponent(id)}`);
        if (!res?.job) return;
        const finished = res.job.status === "done" && store.get("deploy").job?.status !== "done";
        store.set("deploy", { job: res.job });
        if (finished) void actions.loadModels();
      } catch {
      }
    },
    async resumeDeployJob(id) {
      try {
        const res = await post("/spark-dash/api/deploy/job", { action: "resume", id });
        if (res?.job) store.set("deploy", { job: res.job });
      } catch (e) {
        store.set("deploy", { note: { tone: "bad", text: message(e) } });
      }
    },
    async cancelDeployJob(id) {
      try {
        const res = await post("/spark-dash/api/deploy/job", { action: "cancel", id });
        if (res?.job) {
          store.set("deploy", { job: res.job });
          void actions.loadDeployJobs();
        }
      } catch {
      }
    },
    async cleanDeployJob(id) {
      try {
        const res = await post("/spark-dash/api/deploy/job", { action: "clean", id });
        if (res?.job) {
          store.set("deploy", { job: res.job });
          void actions.loadDeployJobs();
        }
      } catch (e) {
        store.set("deploy", { note: { tone: "bad", text: message(e) } });
      }
    }
  };

  // src/client/actions/auth.js
  var authActions = {
    setAuthForm(patch) {
      store.set("auth", { form: { ...store.get("auth").form, ...patch } });
    },
    setAuthMode(mode) {
      store.set("auth", { mode, error: null });
    },
    setPwForm(patch) {
      store.set("accounts", { pwForm: { ...store.get("accounts").pwForm, ...patch } });
    },
    async loadGateway() {
      try {
        const res = await api("/spark-dash/api/gateway");
        store.set("gateway", { data: res.ok ? res : { ok: false, mode: "unpaired", error: res.error }, error: null });
      } catch (e) {
        store.set("gateway", { data: { ok: false, mode: "unpaired", error: message(e) }, error: message(e) });
      }
    },
    async loadAuth() {
      try {
        const res = await api("/spark-dash/api/auth");
        store.set("auth", { session: res.ok ? res : null });
      } catch {
        store.set("auth", { session: null });
      }
    },
    async submitAuth() {
      const { mode, form } = store.get("auth");
      store.set("auth", { busy: true, error: null });
      try {
        const res = await post("/spark-dash/api/auth", { action: mode, username: form.username, password: form.password });
        if (!res.ok) {
          store.set("auth", { busy: false, error: res.error ?? t("loginFailed") });
          return;
        }
        if (res.pending) {
          store.set("auth", { busy: false, mode: "login", form: { username: "", password: "" }, note: t("pendingNote") });
          return;
        }
        store.set("auth", { busy: false, form: { username: "", password: "" }, note: null });
        await actions.loadAuth();
        await actions.loadStatus();
        await actions.checkPlugin();
        void actions.loadTodoSummary();
      } catch (e) {
        store.set("auth", { busy: false, error: message(e) });
      }
    },
    async signOut() {
      await post("/spark-dash/api/auth", { action: "logout" }).catch(() => null);
      store.set("todos", {
        rows: [],
        incomingTransfers: [],
        members: [],
        directory: [],
        projects: [],
        projectFilter: "",
        nlText: "",
        nlError: null,
        drafts: [],
        summary: {
          myOpenCount: 0,
          myOverdueCount: 0,
          incomingTransferCount: 0,
          myBadgeCount: 0,
          myOpenIds: [],
          incomingTransferIds: [],
          incomingTransfers: [],
          myCreatedDoneIds: [],
          myCreatedDoneTop: [],
          topOpen: [],
          createdOpenCount: 0,
          totalOpenCount: null,
          canViewAll: false,
          username: null
        }
      });
      store.set("mcp", { active: false, prefix: "", createdAt: null, lastUsedAt: null, revealedToken: null, note: null });
      await actions.loadAuth();
    },
    async changeMyPassword() {
      const { pwForm } = store.get("accounts");
      store.set("accounts", { pwNote: null });
      try {
        const res = await post("/spark-dash/api/auth", { action: "password", current: pwForm.current, next: pwForm.next });
        store.set("accounts", {
          pwNote: res.ok ? { tone: "ok", text: t("passwordChanged") } : { tone: "bad", text: res.error ?? "failed" }
        });
        if (res.ok) store.set("accounts", { pwForm: { current: "", next: "" } });
      } catch (e) {
        store.set("accounts", { pwNote: { tone: "bad", text: message(e) } });
      }
    },
    /** Personal MCP token management (REQ-018): status / rotate / revoke. */
    async loadMcpToken() {
      try {
        const res = await api("/spark-dash/api/mcp/token");
        if (res?.ok) {
          store.set("mcp", {
            active: Boolean(res.active),
            prefix: res.prefix ?? "",
            createdAt: res.createdAt ?? null,
            lastUsedAt: res.lastUsedAt ?? null,
            url: res.url ?? "https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp"
          });
        }
      } catch {
      }
    },
    async rotateMcpToken() {
      store.set("mcp", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/mcp/token", { action: "rotate" });
        if (!res?.ok) {
          store.set("mcp", { busy: false, note: { tone: "bad", text: res?.error ?? "failed" } });
          return;
        }
        store.set("mcp", {
          busy: false,
          active: true,
          prefix: res.prefix ?? "",
          createdAt: res.createdAt ?? null,
          lastUsedAt: null,
          url: res.url ?? "https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp",
          revealedToken: res.token ?? null,
          note: { tone: "ok", text: t("mcpTokenIssued") }
        });
      } catch (e) {
        store.set("mcp", { busy: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async revokeMcpToken() {
      store.set("mcp", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/mcp/token", { action: "revoke" });
        if (!res?.ok) {
          store.set("mcp", { busy: false, note: { tone: "bad", text: res?.error ?? "failed" } });
          return;
        }
        store.set("mcp", {
          busy: false,
          active: false,
          prefix: "",
          createdAt: null,
          lastUsedAt: null,
          revealedToken: null,
          note: { tone: "ok", text: t("mcpTokenRevoked") }
        });
      } catch (e) {
        store.set("mcp", { busy: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async sendFeedback(summary) {
      const status = store.get("status");
      const agents = store.get("agents");
      const plugin = store.get("plugin");
      store.set("feedback", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/feedback", {
          summary,
          error: status.error ?? null,
          agentResult: agents.result,
          // the upgrade outcome lives in a small note, and that is exactly the text
          // a "the update failed" report needs
          pluginNote: plugin.note?.text ?? null,
          pluginInfo: plugin.info ? { running: plugin.info.running, latest: plugin.info.latest, newer: plugin.info.newer, error: plugin.info.error ?? null } : null,
          userAgent: typeof navigator !== "undefined" && navigator.userAgent || ""
        });
        store.set("feedback", {
          busy: false,
          note: res.ok ? { tone: "ok", text: `${t("feedbackSent")}: ${res.id}` } : { tone: "bad", text: res.error ?? "failed" }
        });
      } catch (e) {
        store.set("feedback", { busy: false, note: { tone: "bad", text: message(e) } });
      }
    }
  };

  // src/client/actions/plugin.js
  var pluginActions = {
    async checkPlugin() {
      try {
        const res = await api("/spark-dash/api/plugin");
        store.set("plugin", { info: res });
      } catch (e) {
        store.set("plugin", { info: { ok: false, error: message(e) } });
      }
    },
    async applyPluginUpdate() {
      store.set("plugin", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/plugin/apply");
        if (res.ok) {
          store.set("plugin", {
            busy: false,
            note: { tone: "ok", text: `${t("updateDone")} \xB7 ${res.from} \u2192 ${res.to}` }
          });
          await actions.checkPlugin();
        } else {
          store.set("plugin", { busy: false, note: { tone: "bad", text: `${t("error")}: ${res.error}` } });
        }
      } catch (e) {
        store.set("plugin", { busy: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async rollbackPlugin() {
      store.set("plugin", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/plugin/rollback");
        store.set("plugin", {
          busy: false,
          note: res.ok ? { tone: "ok", text: `${t("rollbackDone")} \u2192 v${res.restored}` } : { tone: "bad", text: res.error ?? "" }
        });
        await actions.checkPlugin();
      } catch (e) {
        store.set("plugin", { busy: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async restartApp(force) {
      store.set("ui", { restartNote: null });
      try {
        const res = await post("/spark-dash/api/restart", { confirm: true, force: Boolean(force) });
        if (res.ok) store.set("ui", { restartOpen: false, restartNote: { tone: "ok", text: t("restarting") } });
        else if (res.running) {
          store.set("ui", { restartRunning: res.running, restartNote: { tone: "bad", text: `${res.running} ${t("restartRunning")}` } });
        } else store.set("ui", { restartNote: { tone: "bad", text: res.error ?? "failed" } });
      } catch (e) {
        store.set("ui", { restartNote: { tone: "bad", text: message(e) } });
      }
    }
  };

  // src/client/actions/projects.js
  var projectsActions = {
    /** Organizations & projects management (REQ-017). */
    async loadAdminProjects() {
      try {
        const res = await post("/spark-dash/api/admin", { op: "projects", args: { action: "list" } });
        if (res?.ok) {
          const orgs = res.orgs ?? [];
          const currentForm = store.get("projects").form;
          store.set("projects", {
            orgs,
            rows: res.projects ?? [],
            form: { ...currentForm, org_id: currentForm.org_id || (orgs[0] ? String(orgs[0].id) : "") }
          });
        } else {
          store.set("projects", { note: { tone: "bad", text: res?.error ?? "failed" } });
        }
      } catch (e) {
        store.set("projects", { note: { tone: "bad", text: message(e) } });
      }
    },
    setOrgForm(patch) {
      store.set("projects", { orgForm: { ...store.get("projects").orgForm, ...patch } });
    },
    async saveOrg() {
      const { orgForm } = store.get("projects");
      store.set("projects", { note: null });
      try {
        const res = await post("/spark-dash/api/admin", {
          op: "projects",
          args: { action: "org-save", ...orgForm.id ? { id: Number(orgForm.id) } : null, name: orgForm.name }
        });
        if (!res?.ok) store.set("projects", { note: { tone: "bad", text: res?.error ?? "failed" } });
        else store.set("projects", { orgs: res.orgs ?? [], rows: res.projects ?? [], orgForm: { id: "", name: "" }, note: null });
      } catch (e) {
        store.set("projects", { note: { tone: "bad", text: message(e) } });
      }
    },
    async deleteOrg(id) {
      store.set("projects", { note: null });
      try {
        const res = await post("/spark-dash/api/admin", { op: "projects", args: { action: "org-delete", id } });
        if (!res?.ok) store.set("projects", { note: { tone: "bad", text: res?.error ?? "failed" } });
        else store.set("projects", { orgs: res.orgs ?? [], rows: res.projects ?? [], note: null });
      } catch (e) {
        store.set("projects", { note: { tone: "bad", text: message(e) } });
      }
    },
    setProjectForm(patch) {
      store.set("projects", { form: { ...store.get("projects").form, ...patch } });
    },
    editProject(project) {
      store.set("projects", {
        form: {
          id: String(project.id),
          org_id: String(project.org_id ?? ""),
          name: project.name ?? "",
          aliases: project.aliases ?? "",
          description: project.description ?? "",
          url: project.url ?? "",
          status: project.status ?? "active"
        },
        note: null
      });
    },
    async saveProject() {
      const { form, orgs } = store.get("projects");
      store.set("projects", { note: null });
      try {
        const res = await post("/spark-dash/api/admin", {
          op: "projects",
          args: {
            action: "project-save",
            ...form.id ? { id: Number(form.id) } : null,
            org_id: form.org_id ? Number(form.org_id) : orgs[0]?.id ?? void 0,
            name: form.name,
            aliases: form.aliases,
            description: form.description,
            url: form.url ?? "",
            status: form.status || "active"
          }
        });
        if (!res?.ok) {
          store.set("projects", { note: { tone: "bad", text: res?.error ?? "failed" } });
        } else {
          store.set("projects", {
            orgs: res.orgs ?? [],
            rows: res.projects ?? [],
            form: { id: "", org_id: orgs[0] ? String(orgs[0].id) : "", name: "", aliases: "", description: "", url: "", status: "active" },
            note: null
          });
          void actions.loadProjects();
        }
      } catch (e) {
        store.set("projects", { note: { tone: "bad", text: message(e) } });
      }
    },
    /** REQ-023: Project inbox (requirements, bugs & linked todos) + multi-file upload. */
    async loadProjectInbox(projectId) {
      const pid = projectId != null ? Number(projectId) : store.get("projects").selectedId;
      if (!pid) return;
      store.set("projects", { selectedId: pid, inboxBusy: true, note: null });
      try {
        const res = await post("/spark-dash/api/projects/items", { action: "inbox", project_id: pid, ready_only: false });
        if (res?.ok) {
          store.set("projects", {
            selectedId: pid,
            inboxItems: res.items ?? [],
            linkedTodos: res.linkedTodos ?? [],
            inboxBusy: false
          });
        } else {
          store.set("projects", { inboxBusy: false, note: { tone: "bad", text: res?.error ?? "failed" } });
        }
      } catch (e) {
        store.set("projects", { inboxBusy: false, note: { tone: "bad", text: message(e) } });
      }
    },
    /** REQ-034: project feedback becomes a todo on the owner's board (auto-linked). */
    async submitProjectItem({ project_id, kind, title, content, files = [] }) {
      store.set("projects", { submitting: true, note: null });
      const label = kind === "bug" ? "[Bug] " : "[\u9700\u6C42] ";
      const bodyText = String(content ?? "").trim();
      const me = store.get("todos")?.summary?.username || store.get("auth")?.session?.session?.username || "";
      const heading = `${label}${String(title ?? "").trim()}`.slice(0, 120);
      try {
        const res = await post("/spark-dash/api/todos", {
          action: "create",
          title: heading,
          description: [bodyText, me ? `\u63D0\u4EA4\u4EBA\uFF1A${me}` : ""].filter(Boolean).join("\n\n").slice(0, 2e3),
          project_id: Number(project_id),
          feedback: true,
          priority: kind === "bug" ? "high" : "normal"
        });
        if (!res?.ok || !res.todo?.id) {
          store.set("projects", { submitting: false, note: { tone: "bad", text: res?.error ?? "\u63D0\u4EA4\u5931\u8D25" } });
          return false;
        }
        const todoId = res.todo.id;
        for (const file of Array.from(files ?? [])) {
          if (!file || file.size > 20 * 1024 * 1024) continue;
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const raw = String(reader.result ?? "");
              const idx = raw.indexOf(",");
              resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
            };
            reader.onerror = () => reject(new Error("\u8BFB\u53D6\u6587\u4EF6\u5931\u8D25"));
            reader.readAsDataURL(file);
          });
          await post("/spark-dash/api/todos/attachments", {
            action: "upload",
            todo_id: todoId,
            filename: file.name || "attachment.bin",
            mime: file.type || "",
            content_base64: base64
          });
        }
        store.set("projects", { submitting: false });
        void actions.loadProjects();
        void actions.loadTodoSummary();
        await actions.loadProjectInbox(Number(project_id));
        return true;
      } catch (e) {
        store.set("projects", { submitting: false, note: { tone: "bad", text: message(e) } });
        return false;
      }
    },
    async updateProjectItem(id, patch) {
      store.set("projects", { note: null });
      try {
        const res = await post("/spark-dash/api/projects/items", { action: "update", id, ...patch });
        if (!res?.ok) {
          store.set("projects", { note: { tone: "bad", text: res?.error ?? "\u66F4\u65B0\u5931\u8D25" } });
          return false;
        }
        void actions.loadProjects();
        void actions.loadTodoSummary();
        const pid = store.get("projects").selectedId;
        if (pid) await actions.loadProjectInbox(pid);
        return true;
      } catch (e) {
        store.set("projects", { note: { tone: "bad", text: message(e) } });
        return false;
      }
    },
    async deleteProjectItem(id) {
      store.set("projects", { note: null });
      try {
        const res = await post("/spark-dash/api/projects/items", { action: "delete", id });
        if (!res?.ok) {
          store.set("projects", { note: { tone: "bad", text: res?.error ?? "\u5220\u9664\u5931\u8D25" } });
          return;
        }
        void actions.loadProjects();
        void actions.loadTodoSummary();
        const pid = store.get("projects").selectedId;
        if (pid) await actions.loadProjectInbox(pid);
      } catch (e) {
        store.set("projects", { note: { tone: "bad", text: message(e) } });
      }
    },
    async toggleProjectStatus(project, confirm = {}) {
      store.set("projects", { note: null });
      try {
        const action = project.status === "archived" ? "project-activate" : "project-archive";
        const res = await post("/spark-dash/api/admin", { op: "projects", args: { action, id: project.id, ...confirm } });
        if (!res?.ok) store.set("projects", { note: { tone: "bad", text: res?.error ?? "failed" } });
        else {
          store.set("projects", { orgs: res.orgs ?? [], rows: res.projects ?? [], note: null });
          void actions.loadProjects();
        }
      } catch (e) {
        store.set("projects", { note: { tone: "bad", text: message(e) } });
      }
    },
    setSiteForm(patch) {
      store.set("sites", { form: { ...store.get("sites").form, ...patch } });
    },
    /** Fill the form from an existing card: saving then updates that key. */
    editSite(site) {
      store.set("sites", { form: { key: site.key, name: site.name, url: site.url }, note: null });
    },
    /** The company sites live on the gateway, so every machine shows the same cards. */
    async loadSites() {
      try {
        const res = await api("/spark-dash/api/sites");
        if (res?.ok) store.set("sites", { rows: res.sites ?? [], error: null });
        else store.set("sites", { error: res?.error ?? "cannot read the site list" });
      } catch (e) {
        store.set("sites", { error: message(e) });
      }
    },
    async saveSite() {
      const form = store.get("sites").form;
      store.set("sites", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/sites", { action: "save", key: form.key, name: form.name, url: form.url });
        if (!res.ok) store.set("sites", { busy: false, note: { tone: "bad", text: res.error ?? "failed" } });
        else store.set("sites", { busy: false, rows: res.sites ?? [], form: { key: "", name: "", url: "" }, note: null });
      } catch (e) {
        store.set("sites", { busy: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async deleteSite(key) {
      store.set("sites", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/sites", { action: "delete", key });
        if (!res.ok) store.set("sites", { busy: false, note: { tone: "bad", text: res.error ?? "failed" } });
        else store.set("sites", { busy: false, rows: res.sites ?? [], note: null });
      } catch (e) {
        store.set("sites", { busy: false, note: { tone: "bad", text: message(e) } });
      }
    }
  };

  // src/client/actions/spark.js
  var sparkActions = {
    /** REQ-011: single-roundtrip overview aggregate with fallback. */
    async loadOverview() {
      store.set("status", { busy: true, error: null });
      try {
        const res = await api(`/spark-dash/api/overview${query(hostChoice())}`);
        if (res?.ok) {
          if (res.gateway) store.set("gateway", { data: res.gateway });
          if (res.auth) store.set("auth", { session: res.auth });
          if (res.usage) store.set("usage", { data: res.usage });
          if (res.status) {
            store.set("status", { row: res.status, busy: false });
            if (res.status.endpoint) {
              const form = store.get("agents").form;
              store.set("agents", {
                form: {
                  ...form,
                  baseURL: form.baseURL || res.status.endpoint.baseURL,
                  modelId: form.modelId || res.status.endpoint.model,
                  context: res.status.endpoint.contextLength || form.context
                }
              });
            }
          } else {
            store.set("status", { busy: false });
          }
          if (res.dashboard) {
            store.set("dashboard", res.dashboard.ok ? { data: res.dashboard, error: null } : { error: res.dashboard.error ?? "unavailable" });
          }
          return res;
        }
      } catch {
      }
      store.set("status", { busy: false });
      return null;
    },
    /** The page's own navigation: tabs are store state, not local state. */
    openTab(id) {
      store.set("ui", { tab: id });
    },
    /**
     * Dev preview: render the page with a member's permissions so the owner can
     * check the colleague's view without logging out. Display only — requests
     * still run with the owner's credentials, so the data stays real.
     */
    setPreview(role) {
      const value = role === "member" ? "member" : null;
      const currentTab = store.get("ui").tab;
      const adminOnlyTabs = ["users", "models", "services", "bench"];
      const nextTab = value === "member" && adminOnlyTabs.includes(currentTab) ? "overview" : currentTab;
      store.set("ui", { preview: value, tab: nextTab });
      try {
        localStorage.setItem("spark-dash.preview", value ?? "");
      } catch {
      }
    },
    async loadStatus() {
      store.set("status", { busy: true, error: null });
      try {
        let next = await api(`/spark-dash/api/status${query(hostChoice())}`);
        if (!hostChoice() && !next.ok) {
          for (const choice of (next.hosts ?? []).slice(0, 4)) {
            if (choice.alias === next.host?.alias) continue;
            const candidate = await api(`/spark-dash/api/status?host=${encodeURIComponent(choice.alias)}`).catch(() => null);
            if (candidate?.ok || candidate?.reachable) {
              next = candidate;
              store.set("ui", { hostChoice: choice.alias });
              break;
            }
          }
        }
        store.set("status", { row: next, busy: false });
        if (next.endpoint) {
          const form = store.get("agents").form;
          store.set("agents", {
            form: {
              ...form,
              baseURL: form.baseURL || next.endpoint.baseURL,
              modelId: form.modelId || next.endpoint.model,
              context: next.endpoint.contextLength || form.context
            }
          });
        }
      } catch (e) {
        store.set("status", { busy: false, error: message(e) });
      }
    },
    /** Capabilities cost an extra round trip, so they load with the tab that shows them. */
    async loadCapabilities() {
      if (store.get("agents").caps) return;
      try {
        const res = await post("/spark-dash/api/capabilities", { host: resolvedHost() });
        if (res?.ok) store.set("agents", { caps: res });
      } catch {
      }
    },
    async loadDashboard() {
      try {
        const res = await api(`/spark-dash/api/dashboard${query(resolvedHost())}`);
        if (res.ok) store.set("dashboard", { data: res, error: null });
        else store.set("dashboard", { error: res.error ?? "cannot read the dashboard" });
      } catch (e) {
        store.set("dashboard", { error: message(e) });
      }
    },
    async loadModels() {
      if (actions.__loadingModels) return;
      actions.__loadingModels = true;
      store.set("models", { busy: true, error: null });
      try {
        const url = `/spark-dash/api/models${query(resolvedHost())}`;
        const raw = await fetch(url, { headers: { Accept: "application/json" } });
        const text = await raw.text();
        let rows = 0;
        try {
          rows = (JSON.parse(text)?.models ?? []).length;
        } catch {
          rows = -1;
        }
        store.set("models", { debug: `${url} \u2192 HTTP ${raw.status} \xB7 rows: ${rows} \xB7 ${text.slice(0, 160)}` });
        let res = null;
        try {
          res = JSON.parse(text);
        } catch {
          res = null;
        }
        if (!res) {
          store.set("models", { rows: [], busy: false, error: "the server did not answer with JSON (see the line below)" });
          return;
        }
        store.set("models", { rows: res.models ?? [], busy: false });
        if (!res.ok && res.error) store.set("models", { error: res.error });
      } catch (e) {
        store.set("models", { busy: false, error: message(e), debug: `fetch failed: ${e?.name ?? "Error"} \xB7 ${e?.message ?? e}` });
      } finally {
        actions.__loadingModels = false;
      }
    },
    // 0.53.0: switch / deploy / delete carry the L2 confirmation from ConfirmGate.
    async switchModel(model, confirm = {}) {
      store.set("models", { switchAsk: null, switchJob: { state: "running", stages: [] }, error: null });
      try {
        const res = await post("/spark-dash/api/switch", { host: resolvedHost(), id: model.id, model, ...confirm });
        if (res.job) store.set("models", { switchJob: res.job });
        if (!res.ok && res.error) store.set("models", { error: res.error });
      } catch (e) {
        store.set("models", { error: message(e), switchJob: null });
      }
    },
    async updateModel(model, restart) {
      store.set("models", { updateJob: { state: "running", stages: [], modelId: model.id } });
      try {
        const res = await post("/spark-dash/api/update", { host: resolvedHost(), model, restart });
        if (res.job) store.set("models", { updateJob: { ...res.job, modelId: model.id } });
        if (!res.ok && res.error) store.set("models", { error: res.error });
      } catch (e) {
        store.set("models", { error: message(e), updateJob: null });
      }
    },
    async askDelete(model) {
      store.set("models", { delAsk: model.id, delPlan: null, delJob: null });
      try {
        const res = await post("/spark-dash/api/delete/plan", { host: resolvedHost(), model });
        store.set("models", { delPlan: res });
        if (!res.ok) store.set("models", { error: res.error ?? "cannot inspect this model" });
      } catch (e) {
        store.set("models", { error: message(e) });
      }
    },
    async deleteModel(model, confirm = {}) {
      store.set("models", { delJob: { state: "running", stages: [] } });
      try {
        const res = await post("/spark-dash/api/delete", { host: resolvedHost(), model, ...confirm });
        if (res.job) store.set("models", { delJob: res.job });
        if (!res.ok && res.error) store.set("models", { error: res.error });
      } catch (e) {
        store.set("models", { error: message(e), delJob: null });
      }
    },
    /** Follow a switch/update/delete job until it settles, then re-read what it changed. */
    async pollSwitchJob(job) {
      try {
        const res = await api(`/spark-dash/api/job?id=${encodeURIComponent(job.id)}`);
        store.set("models", { switchJob: res.job });
        if (res.job?.state !== "running") {
          await actions.loadStatus();
          await actions.loadModels();
        }
      } catch {
      }
    },
    async pollUpdateJob(job) {
      try {
        const res = await api(`/spark-dash/api/job?id=${encodeURIComponent(job.id)}`);
        store.set("models", { updateJob: { ...res.job, modelId: job.modelId } });
        if (res.job?.state !== "running") {
          await actions.loadModels();
          await actions.loadDashboard();
        }
      } catch {
      }
    },
    async loadUsage() {
      try {
        const res = await api("/spark-dash/api/usage");
        if (res?.ok) store.set("usage", { data: res, error: null });
        else store.set("usage", { error: res?.error ?? "cannot read usage" });
      } catch (e) {
        store.set("usage", { error: message(e) });
      }
    },
    async loadServices() {
      if (actions.__loadingServices) return;
      actions.__loadingServices = true;
      store.set("services", { busy: "load", error: null });
      try {
        const res = await api(`/spark-dash/api/services${query(resolvedHost())}`);
        store.set("services", { rows: res.services ?? [], busy: null });
        if (!res.ok && res.error) store.set("services", { error: res.error });
      } catch (e) {
        store.set("services", { busy: null, error: message(e) });
      } finally {
        actions.__loadingServices = false;
      }
    },
    async serviceAct(service, action, confirm = {}) {
      store.set("services", { busy: `${service.id}:${action}`, error: null });
      try {
        const res = await post("/spark-dash/api/services/action", { host: resolvedHost(), service, action, ...confirm });
        const note = { action, detail: res.detail ?? null, kept: res.kept ?? null };
        store.set("services", { note, busy: null, error: res.ok ? null : res.error ?? res.detail ?? "action failed" });
        await actions.loadServices();
      } catch (e) {
        store.set("services", { busy: null, error: message(e) });
      }
    },
    async loadBenchHistory() {
      try {
        const res = await api("/spark-dash/api/bench");
        store.set("bench", { history: res.history ?? [] });
      } catch {
      }
    },
    async runBench() {
      store.set("bench", { busy: true, error: null });
      try {
        const res = await post("/spark-dash/api/bench", { host: resolvedHost(), contextTokens: 131072 });
        if (!res.ok) store.set("bench", { busy: false, error: res.error ?? "measurement failed" });
        else store.set("bench", { busy: false, run: res.run, ...res.history ? { history: res.history } : null });
        if (!res.history) await actions.loadBenchHistory();
      } catch (e) {
        store.set("bench", { busy: false, error: message(e) });
      }
    },
    async checkPlan(kind = "llm") {
      const url = store.get("deploy").url;
      store.set("deploy", { planKind: kind, planBusy: true, plan: null });
      store.set("status", { error: null });
      try {
        const res = await post("/spark-dash/api/deploy/plan", { host: resolvedHost(), url, kind });
        store.set("deploy", { plan: { ...res, url }, planBusy: false });
        if (!res.ok && res.error) store.set("status", { error: res.error });
        return res;
      } catch (e) {
        store.set("deploy", { planBusy: false });
        store.set("status", { error: message(e) });
        return null;
      }
    },
    async startDeploy(kind = "llm", confirm = {}) {
      store.set("deploy", { planKind: kind, jobBusy: true });
      store.set("status", { error: null });
      try {
        const res = await post("/spark-dash/api/deploy", { host: resolvedHost(), url: store.get("deploy").url, kind, ...confirm });
        if (res.job) store.set("deploy", { job: { ...res.job, stages: res.job.stages ?? [] } });
        if (!res.ok && res.error) store.set("status", { error: res.error });
      } catch (e) {
        store.set("status", { error: message(e) });
      } finally {
        store.set("deploy", { jobBusy: false });
      }
    },
    async pollDeployJob(job) {
      try {
        const res = await api(`/spark-dash/api/deploy/status?id=${encodeURIComponent(job.id)}`);
        const next = res.job;
        if (next?.state === "done" && job.state !== "done") void actions.loadModels();
        store.set("deploy", { job: next });
      } catch {
      }
    },
    /** Write the endpoint into the local agents (member: their own DSH). */
    async writeAgents(action, override = {}) {
      const form = store.get("agents").form;
      const caps = store.get("agents").caps ?? store.get("status").row?.capabilities;
      store.set("agents", { busy: action });
      store.set("status", { error: null });
      try {
        const res = await post("/spark-dash/api/agents", {
          action,
          host: resolvedHost(),
          baseURL: override.baseURL ?? form.baseURL,
          modelId: override.modelId ?? form.modelId,
          context: override.context ?? (Number(form.context) || void 0),
          alias: override.alias ?? (form.alias || void 0),
          modalities: caps?.modalities
        });
        store.set("agents", { result: res, busy: null });
        if (!res.ok && res.error) store.set("status", { error: res.error });
        await actions.loadStatus();
      } catch (e) {
        store.set("agents", { busy: null });
        store.set("status", { error: message(e) });
      }
    },
    /**
     * Every data source the page shows, so a new tab cannot be added without being
     * loaded when the page opens.
     *
     * The dashboard is not here: it needs a capability (REQ-003), and a member
     * without it must not poll a 403 every two seconds. The overview tab asks for
     * it on entry instead.
     */
    loadAll() {
      const menus = store.get("auth")?.session?.menus;
      const allowed = (need) => {
        if (!Array.isArray(menus)) return true;
        if (menus.includes("*")) return true;
        const wanted = Array.isArray(need) ? need : [need];
        return wanted.some((id) => menus.includes(id));
      };
      void actions.loadProjects();
      if (allowed("menu.overview")) {
        void actions.loadStatus();
        void actions.loadBenchHistory();
      }
      if (allowed(["menu.models", "menu.aiagent"])) {
        void actions.loadModels();
        void actions.loadServices();
      }
    }
  };

  // src/client/actions/todoFlow.js
  var todoFlowActions = {
    async submitTodoReply(id, replyText, mode = "complete") {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos", {
          action: "reply",
          id,
          reply_text: String(replyText ?? ""),
          mode
        });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "failed" } });
          return false;
        }
        store.set("todos", { saving: false, ...res.summary ? { summary: res.summary } : null });
        await actions.loadTodos();
        return true;
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
        return false;
      }
    },
    async uploadTodoAttachment(todoId, file) {
      if (!file) return false;
      if (file.size > 20 * 1024 * 1024) {
        store.set("todos", { note: { tone: "bad", text: "\u5355\u4E2A\u9644\u4EF6\u4E0D\u80FD\u8D85\u8FC7 20MB" } });
        return false;
      }
      store.set("todos", { saving: true, note: null });
      try {
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = String(reader.result ?? "");
            const comma = result.indexOf(",");
            resolve(comma >= 0 ? result.slice(comma + 1) : result);
          };
          reader.onerror = () => reject(new Error("\u8BFB\u53D6\u6587\u4EF6\u5931\u8D25"));
          reader.readAsDataURL(file);
        });
        const res = await post("/spark-dash/api/todos/attachments", {
          action: "upload",
          todo_id: todoId,
          filename: file.name || "attachment.bin",
          mime: file.type || "",
          content_base64: base64
        });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "\u4E0A\u4F20\u5931\u8D25" } });
          return false;
        }
        store.set("todos", { saving: false });
        await actions.loadTodos();
        return true;
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
        return false;
      }
    },
    async deleteTodoAttachment(attId) {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos/attachments", { action: "delete", id: attId });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "\u5220\u9664\u5931\u8D25" } });
          return false;
        }
        store.set("todos", { saving: false });
        await actions.loadTodos();
        return true;
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
        return false;
      }
    },
    async transferTodo(id, to, note = "") {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos", { action: "transfer", id, to, note });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "\u8F6C\u4EA4\u5931\u8D25" } });
          return false;
        }
        store.set("todos", { saving: false, ...res.summary ? { summary: res.summary } : null });
        await actions.loadTodos();
        return true;
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
        return false;
      }
    },
    async cancelTodoTransfer(id) {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos", { action: "cancel_transfer", id });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "\u64A4\u56DE\u5931\u8D25" } });
          return;
        }
        store.set("todos", { saving: false, ...res.summary ? { summary: res.summary } : null });
        await actions.loadTodos();
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async acceptTodoTransfer(id) {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos", { action: "accept_transfer", id });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "\u63A5\u6536\u5931\u8D25" } });
          return;
        }
        store.set("todos", { saving: false, ...res.summary ? { summary: res.summary } : null });
        await actions.loadTodos();
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async rejectTodoTransfer(id, note = "") {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos", { action: "reject_transfer", id, note });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "\u9000\u56DE\u5931\u8D25" } });
          return;
        }
        store.set("todos", { saving: false, ...res.summary ? { summary: res.summary } : null });
        await actions.loadTodos();
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
      }
    },
    /** REQ-025: add a lightweight progress comment on a todo or project item. */
    async addComment(targetType, targetId, content) {
      const clean = String(content ?? "").trim();
      if (!clean) return { ok: false, error: "comment is required" };
      try {
        const res = await post("/spark-dash/api/comments", {
          action: "add",
          target_type: targetType,
          target_id: targetId,
          content: clean
        });
        if (!res?.ok) return { ok: false, error: res?.error ?? "failed" };
        if (targetType === "todo") await actions.loadTodos();
        else {
          const sel = store.get("projects").selectedId;
          if (sel) await actions.loadProjectInbox(sel);
        }
        return { ok: true, comment: res.comment, comments: res.comments ?? [] };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    },
    async deleteComment(commentId, targetType) {
      try {
        const res = await post("/spark-dash/api/comments", { action: "delete", id: commentId });
        if (!res?.ok) return { ok: false, error: res?.error ?? "failed" };
        if (targetType === "todo") await actions.loadTodos();
        else {
          const sel = store.get("projects").selectedId;
          if (sel) await actions.loadProjectInbox(sel);
        }
        return { ok: true };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    }
  };

  // src/client/actions/todos.js
  var todosActions = {
    /** Team todos (REQ-015): badges, directory, list and mutations. */
    async loadTodoSummary() {
      try {
        const res = await api("/spark-dash/api/todos/summary");
        if (res?.ok) {
          store.set("todos", {
            summary: {
              myOpenCount: Number(res.myOpenCount ?? 0),
              myOverdueCount: Number(res.myOverdueCount ?? 0),
              incomingTransferCount: Number(res.incomingTransferCount ?? 0),
              myBadgeCount: Number(res.myBadgeCount ?? (res.myOpenCount ?? 0) + (res.incomingTransferCount ?? 0)),
              adminPendingInboxCount: Number(res.adminPendingInboxCount ?? 0),
              myOpenIds: Array.isArray(res.myOpenIds) ? res.myOpenIds : [],
              incomingTransferIds: Array.isArray(res.incomingTransferIds) ? res.incomingTransferIds : [],
              incomingTransfers: Array.isArray(res.incomingTransfers) ? res.incomingTransfers : [],
              myCreatedDoneIds: Array.isArray(res.myCreatedDoneIds) ? res.myCreatedDoneIds : [],
              myCreatedDoneTop: Array.isArray(res.myCreatedDoneTop) ? res.myCreatedDoneTop : [],
              topOpen: Array.isArray(res.topOpen) ? res.topOpen : [],
              createdOpenCount: Number(res.createdOpenCount ?? 0),
              totalOpenCount: res.totalOpenCount ?? null,
              canViewAll: Boolean(res.canViewAll),
              username: res.username ?? null
            }
          });
        }
      } catch {
      }
    },
    async loadMembers() {
      try {
        const res = await api("/spark-dash/api/members");
        if (res?.ok) {
          const directory = Array.isArray(res.directory) ? res.directory : (res.members ?? []).map((name) => ({ username: name, note: "" }));
          store.set("todos", { members: res.members ?? directory.map((d) => d.username), directory });
        }
      } catch {
      }
    },
    async loadProjects() {
      try {
        const res = await api("/spark-dash/api/projects");
        if (res?.ok) {
          const list = res.projects ?? [];
          store.set("todos", { projects: list });
          store.set("projects", { visible: list });
        }
      } catch {
      }
    },
    async loadTodos(override = {}) {
      const current = store.get("todos");
      const scope = override.scope ?? current.scope ?? "mine";
      const status = override.status ?? current.status ?? "open";
      const projectFilter = override.projectFilter !== void 0 ? override.projectFilter : current.projectFilter ?? "";
      store.set("todos", { scope, status, projectFilter, busy: true, error: null });
      try {
        const res = await post("/spark-dash/api/todos", {
          action: "list",
          scope,
          status,
          ...projectFilter ? { project_id: projectFilter } : null
        });
        if (res?.ok) {
          store.set("todos", {
            rows: res.todos ?? [],
            incomingTransfers: Array.isArray(res.incomingTransfers) ? res.incomingTransfers : [],
            ...res.summary ? { summary: res.summary } : null,
            busy: false,
            error: null
          });
        } else {
          store.set("todos", { busy: false, error: res?.error ?? "cannot load todos" });
        }
      } catch (e) {
        store.set("todos", { busy: false, error: message(e) });
      }
    },
    setTodoFilter(patch) {
      void actions.loadTodos(patch);
    },
    openTodoComposer(todo = null) {
      const current = store.get("todos");
      const me = current.summary?.username || store.get("auth").session?.session?.username || "";
      const defaultPid = todo ? todo.project_id != null ? String(todo.project_id) : "" : current.projectFilter && current.projectFilter !== "none" ? String(current.projectFilter) : "";
      const selectedProj = defaultPid ? (current.projects ?? []).find((p) => String(p.id) === defaultPid) : null;
      const pool = selectedProj ? (selectedProj.members ?? []).map((m) => m.username) : current.members ?? [];
      const defaultAssignee = me && pool.includes(me) ? me : pool[0] ?? me;
      if (todo) {
        store.set("todos", {
          composerOpen: true,
          note: null,
          form: {
            id: todo.id,
            title: todo.title ?? "",
            description: todo.description ?? "",
            assignee: todo.assignee ?? defaultAssignee,
            project_id: todo.project_id != null ? String(todo.project_id) : "",
            priority: todo.priority ?? "normal",
            due_date: todo.due_date ?? ""
          }
        });
      } else {
        store.set("todos", {
          composerOpen: true,
          note: null,
          form: { id: null, title: "", description: "", assignee: defaultAssignee, project_id: defaultPid, priority: "normal", due_date: "" }
        });
      }
    },
    closeTodoComposer() {
      store.set("todos", { composerOpen: false, note: null });
    },
    /** REQ-019: in-panel natural-language one-liner parsing + preview editing + batch publish. */
    setTodoNlText(nlText) {
      store.set("todos", { nlText });
    },
    async parseTodoNl() {
      const current = store.get("todos");
      const text = String(current.nlText ?? "").trim();
      if (!text) return;
      store.set("todos", { nlBusy: true, nlError: null, note: null });
      try {
        const defaultProj = current.projectFilter && current.projectFilter !== "none" ? current.projectFilter : void 0;
        const res = await post("/spark-dash/api/todos/parse", {
          text,
          ...defaultProj ? { default_project_id: Number(defaultProj) } : null
        });
        if (!res?.ok) {
          store.set("todos", { nlBusy: false, nlError: res?.error ?? "AI parse failed" });
          return;
        }
        const drafts = (res.items ?? []).map((item, idx) => ({
          _key: `${Date.now()}-${idx}`,
          title: item.title ?? "",
          description: item.description ?? "",
          assignee: item.assignee ?? "",
          project_id: item.project_id != null ? String(item.project_id) : "",
          priority: item.priority ?? "normal",
          due_date: item.due_date ?? "",
          issues: Array.isArray(item.issues) ? item.issues : [],
          error: null
        }));
        store.set("todos", { nlBusy: false, nlError: null, drafts });
      } catch (e) {
        store.set("todos", { nlBusy: false, nlError: message(e) });
      }
    },
    updateTodoDraft(index, patch) {
      const current = store.get("todos");
      const next = (current.drafts ?? []).map((draft, idx) => {
        if (idx !== index) return draft;
        const merged = { ...draft, ...patch, error: null };
        if (Object.prototype.hasOwnProperty.call(patch, "project_id") && merged.project_id) {
          const proj = (current.projects ?? []).find((p) => String(p.id) === String(merged.project_id));
          const allowed = (proj?.members ?? []).map((m) => m.username);
          if (allowed.length > 0 && !allowed.includes(merged.assignee)) {
            merged.assignee = allowed[0];
          }
        }
        merged.issues = [];
        return merged;
      });
      store.set("todos", { drafts: next });
    },
    removeTodoDraft(index) {
      const current = store.get("todos");
      store.set("todos", { drafts: (current.drafts ?? []).filter((_, idx) => idx !== index) });
    },
    clearTodoDrafts() {
      store.set("todos", { drafts: [], nlError: null });
    },
    async publishTodoDrafts() {
      const { drafts } = store.get("todos");
      if (!drafts || drafts.length === 0) return;
      store.set("todos", { publishingDrafts: true, note: null });
      const remaining = [];
      let publishedCount = 0;
      let lastSummary = null;
      try {
        for (const draft of drafts) {
          const linkedPid = draft.project_id && draft.project_id !== "none" ? Number(draft.project_id) : null;
          const res = await post("/spark-dash/api/todos", {
            action: "create",
            title: String(draft.title ?? "").trim(),
            description: String(draft.description ?? "").trim(),
            assignee: String(draft.assignee ?? "").trim(),
            priority: draft.priority || "normal",
            due_date: draft.due_date || "",
            ...linkedPid ? { project_id: linkedPid } : null
          });
          if (!res?.ok) {
            remaining.push({ ...draft, error: res?.error ?? "failed" });
          } else {
            publishedCount += 1;
            if (res.summary) lastSummary = res.summary;
          }
        }
        store.set("todos", {
          publishingDrafts: false,
          drafts: remaining,
          ...remaining.length === 0 ? { nlText: "" } : null,
          ...lastSummary ? { summary: lastSummary } : null,
          note: remaining.length === 0 ? { tone: "ok", text: `${t("todoDraftsPublished")} (${publishedCount})` } : { tone: "bad", text: `${publishedCount} / ${drafts.length}` }
        });
        await actions.loadTodos();
      } catch (e) {
        store.set("todos", { publishingDrafts: false, note: { tone: "bad", text: message(e) } });
      }
    },
    setTodoForm(patch) {
      const current = store.get("todos");
      const next = { ...current.form, ...patch };
      if (Object.prototype.hasOwnProperty.call(patch, "project_id") && next.project_id) {
        const proj = (current.projects ?? []).find((p) => String(p.id) === String(next.project_id));
        const allowed = (proj?.members ?? []).map((m) => m.username);
        if (allowed.length > 0 && !allowed.includes(next.assignee)) {
          next.assignee = allowed[0];
        }
      }
      store.set("todos", { form: next });
    },
    async saveTodo() {
      const { form } = store.get("todos");
      store.set("todos", { saving: true, note: null });
      try {
        const projectField = form.project_id ? Number(form.project_id) : null;
        const payload = form.id ? {
          action: "update",
          id: form.id,
          title: form.title,
          description: form.description,
          assignee: form.assignee,
          project_id: projectField,
          priority: form.priority,
          due_date: form.due_date,
          // The editor is an explicit submit; a reassignment made here has
          // already been asked for. The quick reassign path uses ConfirmGate.
          confirm: true
        } : {
          action: "create",
          title: form.title,
          description: form.description,
          assignee: form.assignee,
          ...projectField ? { project_id: projectField } : null,
          priority: form.priority,
          due_date: form.due_date
        };
        const res = await post("/spark-dash/api/todos", payload);
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "failed" } });
          return;
        }
        store.set("todos", {
          saving: false,
          composerOpen: false,
          note: null,
          ...res.summary ? { summary: res.summary } : null
        });
        await actions.loadTodos();
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async updateTodoStatus(id, status) {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos", { action: "update", id, status });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "failed" } });
          return;
        }
        store.set("todos", { saving: false, ...res.summary ? { summary: res.summary } : null });
        await actions.loadTodos();
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async reassignTodo(id, assignee, confirm = {}) {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos", { action: "update", id, assignee, ...confirm });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "failed" } });
          return;
        }
        store.set("todos", { saving: false, ...res.summary ? { summary: res.summary } : null });
        await actions.loadTodos();
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
      }
    },
    // 0.53.0: deletion is an L1 destructive action -- the caller passes the
    // confirmation payload it got from ConfirmGate; the gateway refuses a bare call.
    async deleteTodo(id, confirm = {}) {
      store.set("todos", { saving: true, note: null });
      try {
        const res = await post("/spark-dash/api/todos", { action: "delete", id, ...confirm });
        if (!res?.ok) {
          store.set("todos", { saving: false, note: { tone: "bad", text: res?.error ?? "failed" } });
          return;
        }
        store.set("todos", { saving: false, ...res.summary ? { summary: res.summary } : null });
        await actions.loadTodos();
      } catch (e) {
        store.set("todos", { saving: false, note: { tone: "bad", text: message(e) } });
      }
    }
  };

  // src/client/actions/users.js
  var usersActions = {
    /** REQ-011 / REQ-028: single-roundtrip admin aggregate for Users workbench. */
    async loadUsersOverview() {
      try {
        const res = await api("/spark-dash/api/users/overview");
        if (res?.ok) {
          store.set("accounts", { rows: res.accounts ?? [], sessions: res.sessions ?? [] });
          store.set("menus", { catalog: res.menuCatalog ?? [] });
          store.set("projects", { orgs: res.orgs ?? [], rows: res.projects ?? [] });
          store.set("feedback", { list: res.feedback ?? [] });
          return res;
        }
      } catch {
      }
      await Promise.all([
        actions.loadAccounts(),
        actions.loadMenusCatalog(),
        actions.loadAdminProjects(),
        actions.loadFeedback()
      ]);
      return null;
    },
    setAdminForm(patch) {
      store.set("accounts", { form: { ...store.get("accounts").form, ...patch } });
    },
    async loadAccounts() {
      const call = (op, args = {}) => post("/spark-dash/api/admin", { op, args });
      const [acc, ses] = await Promise.all([call("accounts", { action: "list" }), call("sessions", { action: "list" })]);
      store.set("accounts", { rows: acc.accounts ?? [], sessions: ses.sessions ?? [] });
      if (!acc.ok && acc.error) store.set("accounts", { note: { tone: "bad", text: acc.error } });
    },
    async accountAct(op, args) {
      store.set("accounts", { note: null });
      try {
        const res = await post("/spark-dash/api/admin", { op, args });
        if (!res.ok) store.set("accounts", { note: { tone: "bad", text: res.error ?? "failed" } });
        else if (args.action === "create") {
          store.set("accounts", { note: { tone: "ok", text: `\u9080\u8BF7\u7801 ${res.code}\uFF08${res.expiresInHours} \u5C0F\u65F6\u5185\u6709\u6548\uFF09` } });
        }
        await actions.loadAccounts();
      } catch (e) {
        store.set("accounts", { note: { tone: "bad", text: message(e) } });
      }
    },
    /**
     * 0.50.0: a menu is the permission. The gateway decides with the list on each
     * account; the panel only shows and edits the checkboxes.
     */
    async loadMenusCatalog() {
      try {
        const res = await post("/spark-dash/api/admin", { op: "menus", args: { action: "list" } });
        if (res.ok) store.set("menus", { catalog: res.catalog ?? [] });
        else store.set("menus", { note: { tone: "bad", text: res.error ?? "failed" } });
      } catch (e) {
        store.set("menus", { note: { tone: "bad", text: message(e) } });
      }
    },
    /** Replace one account's menus (the checkbox list's Save button). */
    async setMemberMenus(username, menus) {
      try {
        const res = await post("/spark-dash/api/admin", { op: "menus", args: { action: "assign", username, menus } });
        if (!res?.ok) {
          store.set("menus", { note: { tone: "bad", text: res?.error ?? "failed" } });
          return { ok: false, error: res?.error ?? "failed" };
        }
        await actions.loadAccounts();
        return { ok: true };
      } catch (e) {
        store.set("menus", { note: { tone: "bad", text: message(e) } });
        return { ok: false, error: message(e) };
      }
    },
    /** Clicking one menu chip removes or grants it immediately. */
    async toggleMemberMenu(username, menu) {
      const row = (store.get("accounts").rows ?? []).find((entry) => entry.username === username);
      if (row?.role === "admin") return { ok: true, admin: true };
      const current = Array.isArray(row?.menus) ? row.menus : [];
      const next = current.includes(menu) ? current.filter((entry) => entry !== menu) : [...current, menu];
      return actions.setMemberMenus(username, next);
    },
    /** Replace one account's authorized projects (the checkbox list's Save button). */
    async setMemberProjects(username, projectIds) {
      const next = [...new Set((projectIds ?? []).map(Number).filter((id) => Number.isFinite(id)))];
      try {
        const res = await post("/spark-dash/api/admin", {
          op: "projects",
          args: { action: "assign-member", username, project_ids: next }
        });
        if (!res?.ok) {
          store.set("projects", { note: { tone: "bad", text: res?.error ?? "failed" } });
          return { ok: false, error: res?.error ?? "failed" };
        }
        store.set("projects", { orgs: res.orgs ?? [], rows: res.projects ?? [] });
        await actions.loadAccounts();
        void actions.loadProjects();
        return { ok: true };
      } catch (e) {
        store.set("projects", { note: { tone: "bad", text: message(e) } });
        return { ok: false, error: message(e) };
      }
    },
    /** Clicking a project chip's × revokes that one project. */
    async toggleMemberProject(username, projectId) {
      const row = (store.get("accounts").rows ?? []).find((entry) => entry.username === username);
      const current = Array.isArray(row?.projects) ? row.projects.map(Number) : [];
      const pid = Number(projectId);
      const next = current.includes(pid) ? current.filter((id) => id !== pid) : [...current, pid];
      return actions.setMemberProjects(username, next);
    },
    async loadFeedback() {
      try {
        const res = await api("/spark-dash/api/feedback/list");
        store.set("feedback", { list: res.ok ? res.reports ?? [] : [] });
      } catch {
        store.set("feedback", { list: [] });
      }
    },
    /** REQ-025: Feishu group webhook config (admin only, masked URLs only). */
    async loadNotifyConfig() {
      try {
        const res = await api("/spark-dash/api/admin/notify");
        if (res?.ok && res.notify) store.set("notify", { data: res.notify });
      } catch {
      }
    },
    async saveNotifyConfig(payload) {
      store.set("notify", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/admin/notify", { action: "save", ...payload });
        if (!res?.ok) {
          store.set("notify", { busy: false, note: { tone: "bad", text: res?.error ?? "failed" } });
          return { ok: false };
        }
        store.set("notify", { busy: false, data: res.notify, note: { tone: "ok", text: t("feishuSaved") } });
        return { ok: true };
      } catch (e) {
        store.set("notify", { busy: false, note: { tone: "bad", text: message(e) } });
        return { ok: false };
      }
    },
    async deleteNotifyConfig(projectId = null) {
      store.set("notify", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/admin/notify", { action: "delete", ...projectId ? { project_id: projectId } : {} });
        if (res?.ok && res.notify) store.set("notify", { busy: false, data: res.notify, note: { tone: "ok", text: t("feishuSaved") } });
        else store.set("notify", { busy: false, note: { tone: "bad", text: res?.error ?? "failed" } });
      } catch (e) {
        store.set("notify", { busy: false, note: { tone: "bad", text: message(e) } });
      }
    },
    async testNotifyWebhook(projectId = null, projectName = "") {
      store.set("notify", { busy: true, note: null });
      try {
        const res = await post("/spark-dash/api/admin/notify", {
          action: "test",
          ...projectId ? { project_id: projectId, project_name: projectName } : {}
        });
        store.set("notify", {
          busy: false,
          note: res?.ok ? { tone: "ok", text: t("feishuTestOk") } : { tone: "bad", text: res?.detail || res?.error || "failed" }
        });
        return res;
      } catch (e) {
        store.set("notify", { busy: false, note: { tone: "bad", text: message(e) } });
        return { ok: false };
      }
    }
  };

  // src/client/actions.js
  var actions = {
    ...sparkActions,
    ...aiTaskActions,
    ...deployJobsActions,
    ...pluginActions,
    ...authActions,
    ...usersActions,
    ...projectsActions,
    ...todosActions,
    ...todoFlowActions
  };

  // src/client/tabs/account.js
  var noteLine = (note, style) => note ? h("div", { style: { ...style ?? {}, color: note.tone === "ok" ? C.okc : C.bad } }, note.text) : null;
  function PasswordFields({ t: t2, accounts, actions: actions2 }) {
    return h(
      "div",
      { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" } },
      h(PasswordField, {
        label: t2("currentPassword"),
        value: accounts.pwForm.current,
        onChange: (value) => actions2.setPwForm({ current: value }),
        t: t2,
        styles: S
      }),
      h(PasswordField, {
        label: t2("newPassword"),
        value: accounts.pwForm.next,
        onChange: (value) => actions2.setPwForm({ next: value }),
        t: t2,
        styles: S
      }),
      h("button", { type: "button", className: "sd-btn sd-btn-primary", style: S.primary, onClick: () => void actions2.changeMyPassword() }, t2("changePassword"))
    );
  }
  function McpAccessSection({ t: t2, actions: actions2 }) {
    const mcp = useSlice("mcp");
    const [open, setOpen2] = useState(false);
    const [copied, setCopied] = useState("");
    const url = mcp.url || "https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp";
    const sample = JSON.stringify(
      {
        mcpServers: {
          "spark-team": {
            url,
            headers: { Authorization: "Bearer <YOUR_MCP_TOKEN>" }
          }
        }
      },
      null,
      2
    );
    const copyText = (tag, value) => {
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(value);
        }
        setCopied(tag);
      } catch {
      }
    };
    return h(
      Card,
      {
        title: t2("mcpAccess"),
        badge: h(
          "span",
          { style: S.pill(mcp.active ? C.okc : C.dim) },
          mcp.active ? `${t2("mcpTokenActive")}${mcp.prefix ? ` \xB7 ${mcp.prefix}` : ""}` : t2("mcpTokenNone")
        ),
        description: t2("mcpAccessHint"),
        style: { marginTop: 12, marginBottom: 14 },
        children: open ? [
          h(
            "div",
            { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
            h("span", { style: S.key }, t2("mcpEndpoint")),
            h("code", { style: { ...S.mono, background: C.layer2, padding: "2px 6px", borderRadius: 4 } }, url)
          ),
          h(
            "div",
            { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" } },
            h(
              "button",
              {
                type: "button",
                className: "sd-btn sd-btn-primary",
                style: S.primary,
                disabled: Boolean(mcp.busy),
                onClick: () => void actions2.rotateMcpToken()
              },
              mcp.active ? t2("mcpTokenRotate") : t2("mcpTokenGenerate")
            ),
            mcp.active ? h(
              "button",
              {
                type: "button",
                className: "sd-btn",
                style: S.danger,
                disabled: Boolean(mcp.busy),
                onClick: () => void actions2.revokeMcpToken()
              },
              t2("mcpTokenRevoke")
            ) : null,
            h(
              "button",
              {
                type: "button",
                className: "sd-btn",
                style: S.btn,
                onClick: () => copyText("cfg", sample)
              },
              copied === "cfg" ? t2("mcpCopied") : t2("mcpCopyConfig")
            )
          ),
          mcp.revealedToken ? h(
            "div",
            {
              style: {
                padding: "8px 10px",
                borderRadius: 8,
                border: `1px solid ${C.warn}`,
                background: C.layer2,
                display: "flex",
                flexDirection: "column",
                gap: 6
              }
            },
            h("div", { style: { fontSize: 11.5, color: C.warn, fontWeight: 600 } }, t2("mcpTokenOnceWarn")),
            h(
              "div",
              { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
              h("code", { style: { ...S.mono, wordBreak: "break-all", flex: 1 } }, mcp.revealedToken),
              h(
                "button",
                {
                  type: "button",
                  className: "sd-btn",
                  style: S.btn,
                  onClick: () => copyText("tok", mcp.revealedToken)
                },
                copied === "tok" ? t2("mcpCopied") : t2("mcpCopyToken")
              )
            )
          ) : null,
          noteLine(mcp.note, { fontSize: 12 }),
          h("div", { style: { ...S.label, marginTop: 4 } }, t2("mcpConfigSample")),
          h(
            "pre",
            {
              style: {
                ...S.mono,
                margin: 0,
                padding: "8px 10px",
                borderRadius: 6,
                background: C.layer2,
                overflowX: "auto",
                fontSize: 11.5,
                lineHeight: 1.5
              }
            },
            sample
          )
        ] : null,
        footer: h(
          "button",
          {
            type: "button",
            className: "sd-btn",
            style: S.btn,
            onClick: () => setOpen2(!open)
          },
          open ? t2("mcpCollapse") : t2("mcpExpand")
        )
      }
    );
  }
  function SignInSection({ t: t2, auth, actions: actions2 }) {
    return sectionEl(
      t2("signIn"),
      h("div", { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, "\u8FD9\u53F0\u673A\u5668\u5DF2\u6709\u7BA1\u7406\u5458\u4EE4\u724C\uFF0C\u53EF\u4EE5\u76F4\u63A5\u7BA1\u7406\uFF1B\u767B\u5F55\u540E\u6539\u7528\u4F60\u7684\u8D26\u53F7\u8EAB\u4EFD\uFF08\u4F1A\u8BDD 30 \u5929\uFF09\u3002"),
      h(Field, { label: t2("username"), value: auth.form.username, onChange: (value) => actions2.setAuthForm({ username: value }) }),
      h(PasswordField, {
        label: t2("password"),
        value: auth.form.password,
        onChange: (value) => actions2.setAuthForm({ password: value }),
        t: t2,
        styles: S
      }),
      auth.error ? h("div", { style: { ...S.err, marginBottom: 8 } }, auth.error) : null,
      auth.note ? h("div", { style: { marginBottom: 8, color: C.okc, fontSize: 12 } }, auth.note) : null,
      h(
        "div",
        { style: { display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" } },
        h("button", { type: "button", className: "sd-btn sd-btn-primary", style: S.primary, disabled: auth.busy, onClick: () => void actions2.submitAuth() }, auth.mode === "login" ? t2("signIn") : t2("signUp")),
        h(
          "button",
          { type: "button", className: "sd-btn", style: S.btn, onClick: () => actions2.setAuthMode(auth.mode === "login" ? "register" : "login") },
          auth.mode === "login" ? t2("signUp") : t2("signIn")
        )
      )
    );
  }
  function AccountBody({ ctx }) {
    const { t: t2, actions: actions2, viewer } = ctx;
    const auth = useSlice("auth");
    const accounts = useSlice("accounts");
    const usage = useSlice("usage").data;
    const signedIn = Boolean(auth.session?.ok);
    const username = auth.session?.session?.username ?? "\u2014";
    const role = auth.session?.session?.role ?? (viewer?.admin ? "admin" : "member");
    const myUsage = usage?.account?.usage;
    return h(
      "div",
      null,
      h("button", { type: "button", className: "sd-btn", style: { ...S.btn, marginBottom: 10 }, onClick: () => actions2.openTab("overview") }, t2("back")),
      signedIn ? h(Card, {
        title: username !== "\u2014" ? username : t2("account"),
        badge: h("span", { style: S.pill(C.dim) }, role),
        description: `${t2("signedInAs")}\uFF1A${username}\uFF08${role}\uFF09`,
        children: [
          h(
            "div",
            { style: { ...S.mono, fontSize: 12 } },
            `${t2("tokensMine")}\uFF1Aprompt ${bigNumber(myUsage?.prompt)} \xB7 ${t2("genTokens")} ${bigNumber(myUsage?.completion)} \xB7 ${t2("requests")} ${myUsage?.requests ?? 0}`
          ),
          h("div", { style: { ...S.h, margin: "8px 0 4px" } }, t2("changePassword")),
          h(PasswordFields, { t: t2, accounts, actions: actions2 }),
          noteLine(accounts.pwNote, { marginTop: 4 })
        ],
        footer: h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => void actions2.signOut() }, t2("signOut"))
      }) : h(
        "div",
        null,
        myUsage ? h(Card, {
          title: t2("tokensMine"),
          badge: h("span", { style: S.pill(C.dim) }, role),
          children: [
            h(
              "div",
              { style: { ...S.mono, fontSize: 12 } },
              `${t2("tokensMine")}\uFF1Aprompt ${bigNumber(myUsage.prompt)} \xB7 ${t2("genTokens")} ${bigNumber(myUsage.completion)} \xB7 ${t2("requests")} ${myUsage.requests ?? 0}`
            )
          ],
          style: { marginBottom: 12 }
        }) : null,
        h(SignInSection, { t: t2, auth, actions: actions2 })
      ),
      h(McpAccessSection, { t: t2, actions: actions2 }),
      viewer?.member ? h("div", { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, t2("memberAccountHint")) : null
    );
  }
  var ACCOUNT = {
    id: "accounts",
    // Reached from the account chip, never from the tab rail.
    needs: null,
    label: (t2) => t2("account"),
    enter: (ctx) => {
      void ctx.actions.loadMcpToken();
      void ctx.actions.loadUsage();
    },
    render: (ctx) => h(AccountBody, { ctx })
  };

  // src/client/tabs/agents.js
  function AgentPick({ ctx }) {
    const { t: t2, actions: actions2, viewer } = ctx;
    const agents = useSlice("agents");
    const models = useSlice("models").rows;
    const status = useSlice("status").row;
    const live = models.filter((model) => model.kind !== "small" && model.running);
    const baseURL = status?.endpoint?.baseURL ?? agents.form.baseURL;
    const writeModel = (model) => actions2.writeAgents("write", {
      modelId: model.servedModelName ?? model.id,
      baseURL,
      context: model.contextLength ?? void 0
    });
    return h(
      "div",
      null,
      h("div", { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, t2("agentsPickHint")),
      live.length === 0 ? h(
        "div",
        null,
        h("div", { style: S.dim }, t2("noRunningModel")),
        h(
          "div",
          { style: { marginTop: 8 } },
          h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => void actions2.loadModels() }, t2("refresh"))
        )
      ) : h(
        CardGrid,
        null,
        live.map((model) => {
          const name = model.servedModelName ?? model.id;
          const usable = Boolean(model.running) && Boolean(baseURL);
          const meta = [
            model.contextLength ? `${t2("context")} ${kb(model.contextLength)}` : null,
            model.port ? `${t2("portHint")} ${model.port}` : null
          ].filter(Boolean).join(" \xB7 ");
          return h(Card, {
            key: model.id ?? name,
            title: name,
            badge: h(
              "span",
              { style: { ...S.pill(model.running ? C.okc : C.dim), display: "inline-flex", alignItems: "center", gap: 4 } },
              h("span", { style: S.dot(Boolean(model.running)) }),
              model.running ? t2("runningNow") : t2("notRunning")
            ),
            description: meta || (model.running ? t2("runningNow") : t2("notRunning")),
            footer: h(
              "button",
              {
                type: "button",
                className: "sd-btn sd-btn-primary",
                style: S.primary,
                disabled: !usable || agents.busy != null,
                title: usable ? t2("writeToAgent") : t2("switchFirst"),
                onClick: () => void writeModel(model)
              },
              agents.busy === "write" ? t2("writing") : t2("writeToAgent")
            )
          });
        })
      ),
      agents.result ? h(
        "div",
        {
          style: {
            marginTop: 10,
            fontSize: 12,
            color: (agents.result.results ?? []).some((row) => row.status === "error") ? C.bad : C.okc
          }
        },
        (agents.result.results ?? []).map((row) => `${row.agent} ${row.status === "error" ? "\u2717" : row.status === "noop" ? "\xB7" : "\u2713"}`).join("   "),
        (agents.result.results ?? []).some((row) => row.status === "error") ? h("span", { style: { ...S.dim, marginLeft: 8 } }, (agents.result.results ?? []).find((row) => row.status === "error")?.error ?? "") : null
      ) : null,
      viewer.member ? h("div", { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, t2("agentsAutoNote")) : null
    );
  }

  // src/client/tabs/bench.js
  function BenchBody({ ctx }) {
    const { t: t2, actions: actions2 } = ctx;
    const bench = useSlice("bench");
    const endpoint = useSlice("status").row?.endpoint;
    const section = sectionEl;
    const kv = kvRows;
    return h(
      "div",
      null,
      section(
        t2("tabBench"),
        h(
          "div",
          { style: { display: "flex", gap: 10, alignItems: "center", marginBottom: 10, flexWrap: "wrap" } },
          h(
            "button",
            { type: "button", className: "sd-btn sd-btn-primary", style: S.primary, onClick: () => void actions2.runBench(), disabled: bench.busy || !endpoint },
            bench.busy ? t2("benchRunning") : t2("benchRun")
          ),
          h("span", { style: S.dim }, t2("benchHint"))
        ),
        bench.error ? h("div", { style: S.err }, `${t2("error")}: ${bench.error}`) : null,
        bench.run ? kv([
          [
            `${t2("prefill")}`,
            `${tps(bench.run.prefill?.tokensPerSecond)} tok/s \xB7 ${bench.run.prefill?.promptTokens ?? "?"} ${t2("promptTokens")} (${t2("requested")} ${bench.run.targetContextTokens}) \xB7 ${t2("ttft")} ${secs(bench.run.prefill?.ttftMs)}`
          ],
          [`${t2("decode")}`, `${tps(bench.run.decode?.tokensPerSecond)} tok/s \xB7 concurrency ${bench.run.decode?.concurrency ?? 1}`],
          [t2("model"), `${bench.run.model} @ ${bench.run.baseURL}`]
        ]) : h("div", { style: S.dim }, t2("benchEmpty"))
      ),
      bench.history.length > 0 ? section(
        t2("history"),
        h(
          "table",
          { style: S.table },
          h("thead", null, h("tr", null, [t2("prefill"), t2("decode"), t2("context"), t2("model"), "time"].map((label) => h("th", { key: label, style: S.th }, label)))),
          h(
            "tbody",
            null,
            bench.history.slice(0, 8).map(
              (run) => h(
                "tr",
                { key: String(run.at) },
                h("td", { style: S.td }, `${tps(run.prefill?.tokensPerSecond)} tok/s`),
                h("td", { style: S.td }, `${tps(run.decode?.tokensPerSecond)} tok/s`),
                h("td", { style: S.td }, kb(run.targetContextTokens)),
                h("td", { style: S.td }, h("span", { style: S.mono }, run.model ?? "\u2014")),
                h("td", { style: S.td }, h("span", { style: S.dim }, new Date(run.at).toLocaleTimeString()))
              )
            )
          )
        )
      ) : null
    );
  }
  var BENCH = {
    id: "bench",
    needs: "tab.bench",
    label: (t2) => t2("tabBench"),
    render: (ctx) => h(BenchBody, { ctx })
  };

  // src/client/handoff.js
  function buildTodoAiPrompt(todo) {
    const lines = [];
    lines.push(`\u8BF7\u5E2E\u6211\u5904\u7406\u56E2\u961F\u5F85\u529E #${todo.id}\uFF1A${todo.title}`);
    if (todo.project_name) lines.push(`- \u6240\u5C5E\u9879\u76EE\uFF1A${todo.project_name}${todo.org_name ? `\uFF08${todo.org_name}\uFF09` : ""}`);
    lines.push(`- \u5F53\u524D\u72B6\u6001\uFF1A${todo.status} \xB7 \u4F18\u5148\u7EA7\uFF1A${todo.priority || "normal"} \xB7 \u8D1F\u8D23\u4EBA\uFF1A${todo.assignee}${todo.due_date ? ` \xB7 \u622A\u6B62\uFF1A${todo.due_date}` : ""}`);
    if (todo.description) lines.push(`- \u8BE6\u7EC6\u8BF4\u660E\uFF1A
${todo.description}`);
    if (todo.reply_text) lines.push(`- \u5DF2\u6709\u56DE\u6267\uFF1A
${todo.reply_text}`);
    const comments = Array.isArray(todo.comments) ? todo.comments : [];
    if (comments.length > 0) {
      lines.push("- \u6700\u8FD1\u8FDB\u5EA6\u8BC4\u8BBA\uFF1A");
      for (const c of comments.slice(-5)) {
        lines.push(`  \xB7 ${c.author}\uFF1A${c.content}`);
      }
    }
    const atts = Array.isArray(todo.attachments) ? todo.attachments : [];
    if (atts.length > 0) {
      lines.push('- \u9644\u4EF6\u6E05\u5355\uFF08\u5982\u9700\u8BFB\u53D6\u6B63\u6587\u6216\u8868\u683C\uFF0C\u8BF7\u8C03\u7528 `team_attachment_read(kind="todo", id=<\u9644\u4EF6ID>)`\uFF09\uFF1A');
      for (const a of atts) {
        lines.push(`  \xB7 #${a.id} ${a.filename} (${a.size ?? 0}B)`);
      }
    }
    lines.push("\n\u8BF7\u5148\u68B3\u7406\u6267\u884C\u6B65\u9AA4\uFF1B\u5B8C\u6210\u540E\u53EF\u4F7F\u7528 `team_todo_update` \u63D0\u4EA4\u56DE\u6267\u6216\u8FFD\u52A0\u8BC4\u8BBA\u3002");
    return lines.join("\n");
  }
  function buildProjectItemAiPrompt(item, project) {
    const kindLabel = item.kind === "bug" ? "Bug \u53CD\u9988" : "\u9700\u6C42\u5EFA\u8BAE";
    const projName = item.project_name || project?.name || `#${item.project_id}`;
    const lines = [];
    lines.push(`\u8BF7\u5E2E\u6211\u5206\u6790\u5E76\u5904\u7406\u9879\u76EE\u300C${projName}\u300D\u7684${kindLabel} #${item.id}\uFF1A${item.title}`);
    lines.push(`- \u5F53\u524D\u72B6\u6001\uFF1A${item.status} \xB7 \u63D0\u62A5\u4EBA\uFF1A${item.creator}${item.synced_ref ? ` \xB7 \u5173\u8054\u7F16\u53F7\uFF1A${item.synced_ref}` : ""}`);
    if (item.content) lines.push(`- \u8BE6\u7EC6\u63CF\u8FF0\uFF1A
${item.content}`);
    if (item.resolution_note) lines.push(`- \u5904\u7406\u8BF4\u660E\uFF1A${item.resolution_note}`);
    const comments = Array.isArray(item.comments) ? item.comments : [];
    if (comments.length > 0) {
      lines.push("- \u6700\u8FD1\u8BC4\u8BBA\uFF1A");
      for (const c of comments.slice(-5)) {
        lines.push(`  \xB7 ${c.author}\uFF1A${c.content}`);
      }
    }
    const atts = Array.isArray(item.attachments) ? item.attachments : [];
    if (atts.length > 0) {
      lines.push('- \u9644\u4EF6\u6E05\u5355\uFF08\u5982\u9700\u8BFB\u53D6\u5185\u5BB9\uFF0C\u8BF7\u8C03\u7528 `team_attachment_read(kind="project_item", id=<\u9644\u4EF6ID>)`\uFF09\uFF1A');
      for (const a of atts) {
        lines.push(`  \xB7 #${a.id} ${a.filename} (${a.size ?? 0}B)`);
      }
    }
    lines.push("\n\u8BF7\u8BC4\u4F30\u65B9\u6848\uFF1B\u5904\u7406\u5B8C\u53EF\u7528 `team_project_item_update` \u56DE\u5199\u72B6\u6001\u4E0E\u7ED3\u679C\u8BF4\u660E\u3002");
    return lines.join("\n");
  }
  function buildUpdateAiPrompt(model, { restart = false, kind = null } = {}) {
    const name = model?.servedModelName || model?.containerName || model?.id || "\u672A\u77E5\u6A21\u578B";
    const lines = [];
    lines.push(`\u8BF7\u66F4\u65B0 Spark \u4E0A\u5DF2\u90E8\u7F72\u7684\u6A21\u578B\u300C${name}\u300D${restart ? "\u5E76\u91CD\u542F" : ""}\u3002`);
    lines.push("");
    lines.push(`- \u914D\u65B9\u76EE\u5F55\uFF1A${model?.dir ?? "\u672A\u77E5"}`);
    lines.push(`- \u5BB9\u5668\uFF1A${model?.containerName ?? "\u672A\u77E5"} \xB7 \u7AEF\u53E3\uFF1A${model?.port ?? "\u672A\u77E5"} \xB7 \u5F53\u524D\u72B6\u6001\uFF1A${model?.running ? "\u8FD0\u884C\u4E2D" : "\u672A\u8FD0\u884C"}`);
    lines.push(`- \u955C\u50CF\uFF1A${model?.image ?? "\u672A\u77E5"}`);
    lines.push("");
    lines.push("\u6309\u4EE5\u4E0B\u8981\u6C42\u6267\u884C\uFF1A");
    lines.push("- \u5148\u5728\u914D\u65B9\u76EE\u5F55\u91CC\u66F4\u65B0\uFF08git pull \u6216\u6309\u914D\u65B9\u8BF4\u660E\u540C\u6B65\uFF09\uFF0C\u4FDD\u7559 .env / weights / \u4E13\u5C5E\u8986\u76D6\uFF0C\u4E0D\u6539\u914D\u65B9\u6587\u4EF6\uFF1B");
    lines.push("- \u82E5\u914D\u65B9\u53D8\u66F4\u9700\u8981\u91CD\u542F\u5F15\u64CE\uFF0C\u5148\u505C\u65E7\u5BB9\u5668\u518D\u542F\u52A8\uFF1B\u5185\u5B58 / \u7AEF\u53E3\u4E0D\u8DB3\u65F6\u6309\u9884\u8BBE\u5148\u505C\u65E7\u518D\u8D77\u65B0\uFF1B");
    const serviceKind = kind ?? model?.kind ?? "llm";
    lines.push(serviceKind === "small" ? "- \u5C31\u7EEA\uFF1A\u5BB9\u5668\u5B58\u5728\u4E14 healthy\uFF0C\u670D\u52A1\u5065\u5EB7\u68C0\u67E5/\u7AEF\u53E3\u6309\u914D\u65B9\u8BF4\u660E\u53EF\u7528\uFF1B" : "- \u5C31\u7EEA\u5FC5\u987B\u6EE1\u8DB3\uFF1A\u5BB9\u5668\u5B58\u5728 + /v1/models \u8FD4\u56DE\u539F served name + smoke \u7528\u8BE5 model \u5E76\u6821\u9A8C\u54CD\u5E94 model \u5B57\u6BB5\uFF1B");
    lines.push("- \u5B8C\u6210\u540E\u5237\u65B0\u6A21\u578B\u5217\u8868\uFF0C\u786E\u8BA4\u9762\u677F\u80FD\u626B\u5230\u8BE5\u6A21\u578B\uFF1B");
    lines.push("- \u5931\u8D25\u56DE\u6EDA\u5230\u66F4\u65B0\u524D\u7684\u7248\u672C / \u914D\u7F6E\uFF0C\u4E0D\u8981\u7559\u4E0B\u534A\u622A\u72B6\u6001\u3002");
    lines.push("");
    lines.push("\u5B8C\u6210\u540E\u8F93\u51FA\uFF1A\u66F4\u65B0\u5185\u5BB9\u3001\u6267\u884C\u9636\u6BB5\u3001\u9A8C\u6536\u8BC1\u636E\uFF08\u5BB9\u5668 / model id / smoke\uFF09\u3001\u56DE\u6EDA\u65B9\u5F0F\u3002");
    return lines.join("\n");
  }
  function buildHealthCheckAiPrompt() {
    const lines = [];
    lines.push("\u8BF7\u5BF9 DGX Spark \u505A\u4E00\u6B21\u53EA\u8BFB\u4F53\u68C0\uFF0C\u4E0D\u8981\u505C\u4EFB\u4F55\u670D\u52A1\u3001\u4E0D\u8981\u6539\u4EFB\u4F55\u914D\u7F6E\u3002");
    lines.push("");
    lines.push("\u68C0\u67E5\u9879\uFF1A");
    lines.push("- \u8C03 spark_status \u770B\u5BB9\u5668\u3001\u7AEF\u70B9\u3001agent \u914D\u7F6E\uFF1B");
    lines.push("- \u901A\u8FC7 ssh \u68C0\u67E5\uFF1Adocker ps \u662F\u5426\u6709\u5F02\u5E38/\u91CD\u542F\u4E2D\u7684\u5BB9\u5668\u3001ss -ltln \u7AEF\u53E3\u5360\u7528\uFF088888 \u7B49\uFF09\u3001MemAvailable\u3001nvidia-smi \u6E29\u5EA6\u4E0E\u663E\u5B58\u3001\u78C1\u76D8\u4F59\u91CF\uFF1B");
    lines.push("- \u68C0\u67E5 spark-dash-gateway \u672C\u5730\u4E0E\u516C\u7F51 healthz\uFF0C\u4EE5\u53CA dsh / zcode / hermes / mimo \u7684 provider \u662F\u5426\u90FD\u6307\u5411\u5F53\u524D\u8FD0\u884C\u6A21\u578B\u3002");
    lines.push("");
    lines.push("\u8F93\u51FA\u4E09\u90E8\u5206\uFF1A");
    lines.push("1) \u603B\u4F53\u7ED3\u8BBA\uFF08\u6B63\u5E38 / \u6709\u98CE\u9669 / \u5F02\u5E38\uFF09\uFF1B");
    lines.push("2) \u5F02\u5E38\u6E05\u5355\uFF08\u73B0\u8C61\u3001\u8BC1\u636E\u3001\u5F71\u54CD\uFF09\uFF1B");
    lines.push("3) \u5EFA\u8BAE\u5904\u7F6E\uFF08\u6309\u4F18\u5148\u7EA7\uFF0C\u80FD\u81EA\u52A8\u4FEE\u590D\u7684\u7ED9\u51FA\u6B65\u9AA4\uFF0C\u4F46\u4E0D\u8981\u6267\u884C\uFF09\u3002");
    return lines.join("\n");
  }
  async function handOffToAi({ prompt, uiWorkspace, closePanel }) {
    if (typeof uiWorkspace?.startSession === "function") {
      uiWorkspace.startSession(void 0, { prompt, whenDraftExists: "append" });
      closePanel?.();
      return { ok: true, mode: "session" };
    }
    try {
      if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
        await navigator.clipboard.writeText(prompt);
        return { ok: true, mode: "clipboard" };
      }
    } catch {
    }
    return { ok: false, mode: "unsupported" };
  }

  // src/client/tabs/overview.js
  var dayTotal = (row) => Number(row?.prompt ?? 0) + Number(row?.completion ?? 0);
  function usageSparkline(days, t2) {
    const points = (days ?? []).map((row) => ({ ...row, total: dayTotal(row) }));
    if (points.length < 2) return null;
    const width = 240;
    const height = 40;
    const pad = 4;
    const max = Math.max(1, ...points.map((point) => point.total));
    const step = (width - pad * 2) / (points.length - 1);
    const xy = points.map((point, index) => [pad + index * step, height - pad - point.total / max * (height - pad * 2)]);
    return h(
      "svg",
      { viewBox: `0 0 ${width} ${height}`, width: "100%", height, role: "img", "aria-label": t2("trendTitle"), style: { display: "block" } },
      h("polyline", {
        points: xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "),
        fill: "none",
        stroke: C.brand,
        strokeWidth: 2,
        strokeLinejoin: "round"
      }),
      xy.map(
        ([x, y], index) => h(
          "circle",
          { key: points[index].day, cx: x, cy: y, r: 3, fill: C.brand },
          h("title", null, `${points[index].day} \xB7 ${bigNumber(points[index].total)} tokens \xB7 ${points[index].requests ?? 0} ${t2("requests")}`)
        )
      )
    );
  }
  function TokenCard({ t: t2, usage }) {
    const [open, setOpen2] = useState(false);
    const days = usage?.account?.days ?? [];
    const expandable = days.length >= 2;
    const reqCount = usage?.account?.usage?.requests;
    return h(Card, {
      label: t2("tokensMine"),
      badge: reqCount != null ? h("span", { className: "sd-num", style: S.pill(C.dim) }, `${reqCount} ${t2("requests")}`) : null,
      value: usage ? bigNumber((usage.account?.usage?.prompt ?? 0) + (usage.account?.usage?.completion ?? 0)) : "\u2014",
      unit: "tokens",
      large: true,
      sub: usage?.account ? `prompt ${bigNumber(usage.account.usage.prompt)} \xB7 completion ${bigNumber(usage.account.usage.completion)}` : t2("tokensNeedLogin"),
      ...expandable ? { onClick: () => setOpen2(!open) } : null,
      footer: expandable ? h("span", { style: { fontSize: 11, color: C.brand } }, open ? t2("trendHide") : t2("trendShow")) : null,
      children: open && expandable ? usageSparkline(days, t2) : null
    });
  }
  function OverviewBody({ ctx }) {
    const { t: t2, viewer } = ctx;
    const status = useSlice("status").row;
    const dashboard = useSlice("dashboard");
    const usage = useSlice("usage").data;
    const ai = useSlice("ai");
    const logs = useSlice("logs");
    const section = sectionEl;
    const kv = kvRows;
    const seeMetrics = permits(viewer, "menu.overview");
    const bench = h("div", { style: { marginTop: 10 } }, BENCH.render(ctx));
    useEffect(() => {
      const job = ai.job;
      if (!job || job.state !== "running") return void 0;
      const timer = window.setInterval(() => void ctx.actions.pollAiTask(job), 3e3);
      return () => window.clearInterval(timer);
    }, [ai.job]);
    if (viewer.member) {
      return h(
        "div",
        null,
        seeMetrics ? section(t2("metrics"), h(DashboardPanel, { data: dashboard.data, error: dashboard.error, t: t2 })) : null,
        bench
      );
    }
    const agents = (status?.agents ?? []).filter((row) => row.configured);
    const endpoint = status?.endpoint;
    return h(
      "div",
      null,
      section(
        t2("aiHealth"),
        h(
          "div",
          null,
          h("div", { style: { ...S.dim, marginBottom: 8 } }, t2("aiHealthHint")),
          h(
            "button",
            {
              type: "button",
              className: "sd-btn sd-btn-primary",
              style: S.primary,
              onClick: () => void ctx.actions.startAiTask(buildHealthCheckAiPrompt(), "Spark \u4F53\u68C0", "health")
            },
            t2("aiHealthRun")
          ),
          ai.job ? h(
            "div",
            { style: { marginTop: 6, fontSize: 11.5, color: ai.job.state === "failed" || ai.job.state === "interrupted" ? C.bad : C.dim } },
            `\u540E\u53F0\u4EFB\u52A1\uFF1A${ai.job.task ?? "health"} \xB7 ${ai.job.state}${ai.job.error ? ` \xB7 ${ai.job.error}` : ""} \xB7 \u4F1A\u8BDD ${ai.job.sessionId} \xB7 ${ai.job.state === "interrupted" ? "\u5DF2\u4E2D\u65AD\uFF08\u5BBF\u4E3B\u91CD\u542F\uFF09\uFF0C\u91CD\u65B0\u90E8\u7F72" : "\u957F\u65F6\u95F4\u65E0\u8FDB\u5C55\u70B9\u300C\u67E5\u770B\u4F1A\u8BDD\u300D"}`,
            h(
              "button",
              { type: "button", className: "sd-btn", style: { ...S.btn, marginLeft: 8, padding: "2px 8px", fontSize: 11 }, onClick: () => ctx.uiWorkspace?.openSession?.(ai.job.sessionId) },
              "\u67E5\u770B\u4F1A\u8BDD"
            )
          ) : null
        )
      ),
      section(
        t2("logsTitle"),
        h(
          "div",
          null,
          h("div", { style: { ...S.dim, marginBottom: 8 } }, t2("logsHint")),
          h(
            "button",
            { type: "button", className: "sd-btn", style: S.btn, onClick: () => void ctx.actions.loadLogs(200) },
            t2("logsLoad")
          ),
          logs.lines.length > 0 ? h(
            "pre",
            {
              style: {
                maxHeight: 240,
                overflow: "auto",
                fontSize: 10.5,
                lineHeight: 1.5,
                marginTop: 8,
                padding: "8px 10px",
                border: `1px solid ${C.line}`,
                borderRadius: 8,
                whiteSpace: "pre-wrap",
                wordBreak: "break-all"
              }
            },
            logs.lines.slice(-80).join("\n")
          ) : null
        )
      ),
      section(
        t2("host"),
        h(
          "div",
          { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
          h("span", { style: S.dot(Boolean(status?.reachable)) }),
          h("span", { style: S.mono }, status?.host ? `${status.host.alias} \xB7 ${status.host.host}:${status.host.port}` : "\u2014"),
          h("span", { style: S.dim }, status?.reachable ? t2("reachable") : t2("unreachable")),
          status?.version ? h("span", { style: { ...S.pill(C.dim), marginLeft: 4 } }, `${t2("version")} ${status.version}`) : null
        )
      ),
      seeMetrics ? section(t2("metrics"), h(DashboardPanel, { data: dashboard.data, error: dashboard.error, t: t2 })) : null,
      section(
        t2("engines"),
        (status?.engines ?? []).length === 0 ? h("div", { style: S.dim }, t2("enginesEmpty")) : h(
          "table",
          { style: S.table },
          h(
            "tbody",
            null,
            (status.engines ?? []).slice(0, 8).map(
              (engine) => h(
                "tr",
                { key: engine.containerName },
                h("td", { style: S.td }, h("span", { style: S.mono }, engine.containerName)),
                h("td", { style: S.td }, h("span", { style: S.dim }, engine.image)),
                h("td", { style: S.td }, h("span", { style: S.dim }, engine.status))
              )
            )
          )
        )
      ),
      section(
        t2("endpoint"),
        endpoint ? kv([
          ["URL", endpoint.baseURL],
          [t2("model"), endpoint.model],
          [t2("context"), endpoint.contextLength ? String(endpoint.contextLength) : null],
          [t2("via"), endpoint.via]
        ]) : h("div", { style: S.err }, status?.endpointError ?? t2("endpointEmpty"))
      ),
      section(
        t2("agentsNow"),
        agents.length === 0 ? h("div", { style: S.dim }, t2("agentEmpty")) : h(
          "table",
          { style: S.table },
          h("thead", null, h("tr", null, h("th", { style: S.th }, "agent"), h("th", { style: S.th }, "provider"), h("th", { style: S.th }, "base URL"))),
          h(
            "tbody",
            null,
            agents.flatMap((row) => {
              const list = (row.localEndpoints ?? []).length > 0 ? row.localEndpoints : [{ provider: t2("agentEmpty"), baseURL: "\u2014" }];
              return list.map(
                (endpointRow, index) => h(
                  "tr",
                  { key: `${row.agent}-${index}` },
                  h("td", { style: S.td }, index === 0 ? h("span", { style: S.mono }, row.agent) : ""),
                  h("td", { style: S.td }, h("span", { style: S.dim }, endpointRow.provider)),
                  h("td", { style: S.td }, h("span", { style: S.mono }, endpointRow.baseURL))
                )
              );
            })
          )
        )
      ),
      bench
    );
  }
  var OVERVIEW = {
    id: "overview",
    needs: "menu.overview",
    label: (t2) => t2("tabOverview"),
    /**
     * The dashboard is live data: re-read it whenever the tab is opened — but only
     * for a viewer whose group includes `view.overview.metrics` (REQ-003). The
     * gateway would refuse it, and a refused read every 2 s is noise in the audit.
     */
    enter: (ctx) => {
      if (permits(ctx.viewer, "menu.overview")) ctx.actions.loadDashboard();
    },
    render: (ctx) => h(OverviewBody, { ctx })
  };

  // src/client/tabs/aiagent.js
  function AiAgentBody({ ctx }) {
    const { t: t2, viewer } = ctx;
    const usage = useSlice("usage").data;
    const section = sectionEl;
    if (!permits(viewer, "menu.aiagent")) {
      return h("div", null, section(t2("tokensMine"), h(CardGrid, null, h(TokenCard, { t: t2, usage }))));
    }
    return h(
      "div",
      null,
      section(t2("tokensMine"), h(CardGrid, null, h(TokenCard, { t: t2, usage }))),
      section(t2("agentsPick"), h(AgentPick, { ctx }))
    );
  }
  var AIAGENT = {
    id: "aiagent",
    needs: "menu.aiagent",
    label: (t2) => t2("tabAiAgent"),
    enter: (ctx) => {
      void ctx.actions.loadUsage();
      void ctx.actions.loadModels();
    },
    render: (ctx) => h(AiAgentBody, { ctx })
  };

  // src/client/confirm.js
  var LEVELS = Object.freeze({
    todoDelete: "L1",
    todoReassign: "L1",
    projectArchive: "L1",
    projectDelete: "L2",
    accountDelete: "L2",
    modelSwitch: "L2",
    modelDeploy: "L2",
    modelDelete: "L2"
  });
  var levelOf = (kind) => LEVELS[kind] ?? null;
  var needsTypedName = (kind) => levelOf(kind) === "L2";
  var normalizeName = (value) => String(value ?? "").trim();
  var nameMatches = (kind, expected, typed) => !needsTypedName(kind) || normalizeName(typed) === normalizeName(expected);
  function confirmPayload(kind, typed) {
    return needsTypedName(kind) ? { confirm: true, confirmName: normalizeName(typed) } : { confirm: true };
  }
  function modelDisplayName(model) {
    if (!model) return "";
    const served = String(model.servedModelName ?? "").trim();
    if (served) return served;
    const container = String(model.containerName ?? "").trim();
    if (container) return container;
    const dir = String(model.dir ?? "").trim();
    return dir ? dir.split("/").filter(Boolean).pop() ?? "" : "";
  }
  function repoNameFromUrl(url) {
    const match = String(url ?? "").trim().match(/github\.com[/:]([^/]+)\/([^/#?]+)/i);
    return match ? `${match[1]}/${match[2].replace(/\.git$/i, "")}` : "";
  }
  function ConfirmGate({ t: t2, kind, detail, resourceName = "", value = "", onChange = () => {
  }, onConfirm, onCancel, busy = false, extra = null }) {
    const level = levelOf(kind) ?? "L1";
    const typed = needsTypedName(kind);
    const ready = nameMatches(kind, resourceName, value);
    return h(
      "div",
      {
        style: {
          border: `1px solid ${C.bad}`,
          borderRadius: 8,
          padding: 10,
          display: "flex",
          flexDirection: "column",
          gap: 8,
          background: C.layer1
        }
      },
      h(
        "div",
        { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
        h("span", { style: S.pill(C.bad) }, level),
        h("span", { style: { fontWeight: 600, fontSize: 12.5 } }, t2("confirmTitle"))
      ),
      detail ? h("div", { style: { ...S.dim, fontSize: 11.5 } }, detail) : null,
      extra,
      typed ? h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 4 } },
        h("div", { style: { ...S.dim, fontSize: 11.5 } }, `${t2("confirmTypeName")}: ${resourceName}`),
        h("input", {
          type: "text",
          className: "sd-input",
          value,
          placeholder: resourceName,
          onChange: (event) => onChange(event.target.value),
          style: { ...S.input, width: "100%", fontFamily: "ui-monospace, monospace" }
        })
      ) : null,
      h(
        "div",
        { style: { display: "flex", gap: 8, alignItems: "center" } },
        h(
          "button",
          {
            type: "button",
            className: "sd-btn",
            style: { ...S.danger, opacity: ready && !busy ? 1 : 0.5 },
            disabled: !ready || busy,
            onClick: () => onConfirm(confirmPayload(kind, value))
          },
          busy ? t2("confirmWorking") : t2("confirmYes")
        ),
        h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: onCancel }, t2("cancel"))
      )
    );
  }

  // src/client/tabs/services.js
  function ServicesBody({ ctx }) {
    const { t: t2, actions: actions2 } = ctx;
    const services = useSlice("services");
    const models = useSlice("models");
    const deploy = useSlice("deploy");
    const ai = useSlice("ai");
    const section = sectionEl;
    const setDeploy = (patch) => ctx.store.set("deploy", patch);
    const [deployAsk, setDeployAsk] = useState(false);
    const [deployName, setDeployName] = useState("");
    const [stopFirstAsk, setStopFirstAsk] = useState(true);
    const [switchName, setSwitchName] = useState("");
    const [serviceAsk, setServiceAsk] = useState(null);
    const [serviceName, setServiceName] = useState("");
    const small = models.rows.filter((model) => model.kind === "small");
    const switchTarget = models.switchAsk ? small.find((model) => model.id === models.switchAsk) ?? null : null;
    const deployRepo = repoNameFromUrl(deploy.url);
    useEffect(() => {
      const job = deploy.job;
      if (!job || job.status !== "running") return void 0;
      const timer = window.setInterval(() => void actions2.pollDeployJobStatus(job.id), 5e3);
      return () => window.clearInterval(timer);
    }, [deploy.job]);
    useEffect(() => {
      const job = ai.job;
      if (!job || job.state !== "running") return void 0;
      const timer = window.setInterval(() => void actions2.pollAiTask(job), 3e3);
      return () => window.clearInterval(timer);
    }, [ai.job]);
    return h(
      "div",
      null,
      section(
        t2("addSmallRecipe"),
        h("div", { style: { ...S.dim, marginBottom: 8 } }, t2("addRecipeHint")),
        h(Field, { label: t2("deployURL"), value: deploy.url, onChange: (url) => setDeploy({ url }) }),
        h(
          "div",
          { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
          h(
            "button",
            { type: "button", className: "sd-btn", style: S.btn, onClick: () => void actions2.checkPlan("small"), disabled: deploy.planBusy || !deploy.url.trim() },
            deploy.planBusy ? t2("deployChecking") : t2("check")
          ),
          h(
            "button",
            { type: "button", className: "sd-btn sd-btn-primary", style: S.primary, onClick: async () => {
              setStopFirstAsk(true);
              if (!deploy.plan?.ok || deploy.plan?.url !== deploy.url) await actions2.checkPlan("small");
              setDeployAsk(true);
            }, disabled: deploy.jobBusy || !deploy.url.trim() },
            deploy.jobBusy ? t2("deployRunning") : t2("deploy")
          )
        ),
        deployAsk ? h(ConfirmGate, {
          t: t2,
          kind: "modelDeploy",
          detail: `${deployRepo || deploy.url} \xB7 \u90E8\u7F72\u4F1A\u62C9\u955C\u50CF\u4E0E\u6743\u91CD\u3002`,
          resourceName: deployRepo,
          value: deployName,
          onChange: setDeployName,
          extra: (() => {
            const pre = deploy.plan?.preflight ?? null;
            const stopper = pre?.stopper ?? null;
            const memoryBlocked = Boolean(pre && !pre.ok && (pre.blockers ?? []).some((blocker) => blocker.includes("\u5185\u5B58")));
            return memoryBlocked && stopper ? h(
              "label",
              { style: { display: "flex", gap: 6, alignItems: "center", fontSize: 11.5 } },
              h("input", {
                type: "checkbox",
                checked: stopFirstAsk,
                onChange: (event) => setStopFirstAsk(event.target.checked)
              }),
              `\u505C\u6389\u300C${stopper.model || stopper.container}\u300D\u540E\u90E8\u7F72\uFF08\u671F\u95F4\u6A21\u578B\u4E0D\u53EF\u7528\uFF09`
            ) : null;
          })(),
          onConfirm: (payload) => {
            const pre = deploy.plan?.preflight ?? null;
            const stopper = pre?.stopper ?? null;
            const memoryBlocked = Boolean(pre && !pre.ok && (pre.blockers ?? []).some((blocker) => blocker.includes("\u5185\u5B58")));
            setDeployAsk(false);
            setDeployName("");
            void actions2.startDeployJob({
              url: deploy.url,
              stopFirst: Boolean(memoryBlocked && stopper && stopFirstAsk),
              confirm: payload
            });
          },
          onCancel: () => setDeployAsk(false),
          busy: deploy.jobBusy
        }) : null,
        deploy.job ? h(
          "div",
          { style: { marginTop: 10 } },
          h(
            "div",
            { style: { display: "flex", gap: 8, alignItems: "center", marginBottom: 4 } },
            h("span", { style: jobDot(deploy.job.state ?? deploy.job.status) }),
            h(
              "span",
              { style: S.mono },
              `${deploy.job.state ?? deploy.job.status ?? ""}${deploy.job.error ? ` \xB7 ${deploy.job.error}` : ""}${deploy.job.phase ? ` \xB7 ${deploy.job.phase}` : ""}`
            )
          ),
          (deploy.job.phases ?? []).length > 0 ? h(
            "div",
            { style: { marginBottom: 6 } },
            (deploy.job.phases ?? []).map(
              (phase) => h(
                "div",
                {
                  key: phase.name,
                  style: {
                    fontSize: 11.5,
                    color: phase.state === "failed" ? C.bad : phase.state === "done" ? C.okc : phase.state === "running" ? C.brand : C.dim
                  }
                },
                `${phase.name}: ${phase.state}${phase.detail ? ` \xB7 ${phase.detail}` : ""}`
              )
            )
          ) : stages(deploy.job.stages ?? [], 140),
          deploy.job.status === "running" ? h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => void actions2.cancelDeployJob(deploy.job.id) }, "\u53D6\u6D88\u90E8\u7F72") : null,
          deploy.job.status === "interrupted" || deploy.job.status === "failed" ? h(
            "button",
            { type: "button", className: "sd-btn sd-btn-primary", style: S.primary, onClick: () => void actions2.resumeDeployJob(deploy.job.id) },
            "\u7EE7\u7EED\u90E8\u7F72"
          ) : null
        ) : null,
        ai.job ? h(
          "div",
          { style: { marginTop: 8, fontSize: 11.5, color: ai.job.state === "failed" || ai.job.state === "interrupted" ? C.bad : C.dim } },
          `\u540E\u53F0\u4EFB\u52A1\uFF1A${ai.job.task ?? "deploy"} \xB7 ${ai.job.state}${ai.job.error ? ` \xB7 ${ai.job.error}` : ""} \xB7 \u4F1A\u8BDD ${ai.job.sessionId} \xB7 ${ai.job.state === "interrupted" ? "\u5DF2\u4E2D\u65AD\uFF08\u5BBF\u4E3B\u91CD\u542F\uFF09\uFF0C\u91CD\u65B0\u90E8\u7F72" : "\u957F\u65F6\u95F4\u65E0\u8FDB\u5C55\u70B9\u300C\u67E5\u770B\u4F1A\u8BDD\u300D"}`,
          h(
            "button",
            { type: "button", className: "sd-btn", style: { ...S.btn, marginLeft: 8, padding: "2px 8px", fontSize: 11 }, onClick: () => ctx.uiWorkspace?.openSession?.(ai.job.sessionId) },
            "\u67E5\u770B\u4F1A\u8BDD"
          )
        ) : null
      ),
      serviceAsk ? section(
        "",
        h(ConfirmGate, {
          t: t2,
          kind: "modelDelete",
          detail: `\u5220\u9664\u5C0F\u914D\u65B9\u300C${serviceAsk.name ?? serviceAsk.containerName ?? serviceAsk.id}\u300D\u4F1A\u79FB\u9664\u5B83\u7684\u5BB9\u5668\u4E0E\u914D\u65B9\u76EE\u5F55\uFF0C\u6743\u91CD\u6309\u5220\u9664\u8BA1\u5212\u4FDD\u7559\u6216\u6E05\u7406\u3002`,
          resourceName: String(serviceAsk.name ?? serviceAsk.containerName ?? serviceAsk.id ?? ""),
          value: serviceName,
          onChange: setServiceName,
          onConfirm: (payload) => {
            const target = serviceAsk;
            setServiceAsk(null);
            setServiceName("");
            void actions2.serviceAct(target, "delete", payload);
          },
          onCancel: () => {
            setServiceAsk(null);
            setServiceName("");
          },
          busy: services.busy != null
        })
      ) : null,
      switchTarget ? section(
        "",
        h(ConfirmGate, {
          t: t2,
          kind: "modelSwitch",
          detail: `\u6B63\u5728\u8FD0\u884C\u7684\u5C0F\u6A21\u578B\u4F1A\u88AB\u505C\u6B62\uFF0C\u7136\u540E\u542F\u52A8\u300C${modelDisplayName(switchTarget)}\u300D\u3002`,
          resourceName: modelDisplayName(switchTarget),
          value: switchName,
          onChange: setSwitchName,
          onConfirm: (payload) => {
            setSwitchName("");
            ctx.store.set("models", { switchAsk: null });
            void actions2.switchModel(switchTarget, payload);
          },
          onCancel: () => {
            setSwitchName("");
            ctx.store.set("models", { switchAsk: null });
          },
          busy: models.switchJob?.state === "running"
        })
      ) : null,
      small.length > 0 ? section(
        t2("models"),
        h(ModelRows, {
          models: small,
          t: t2,
          switchAsk: models.switchAsk,
          setSwitchAsk: (id) => ctx.store.set("models", { switchAsk: id }),
          busy: models.switchJob?.state === "running" || models.updateJob?.state === "running" || models.delJob?.state === "running",
          onSwitch: (model) => actions2.switchModel(model),
          delAsk: models.delAsk,
          onDelete: (model) => actions2.askDelete(model),
          onUpdate: (model, restart) => void actions2.startAiTask(buildUpdateAiPrompt(model, { restart, kind: "small" }), `\u66F4\u65B0 ${model.servedModelName ?? model.id}`, "update"),
          updateBusy: models.updateJob?.state === "running" ? models.updateJob.modelId : null,
          capsOf: () => null
        })
      ) : null,
      section(
        t2("tabServices"),
        h("div", { style: { ...S.dim, marginBottom: 10 } }, t2("servicesHint")),
        services.error ? h("div", { style: S.err }, `${t2("error")}: ${services.error}`) : null,
        // A service action answers with what it did and what it deliberately kept
        // (a volume, a token). The old code stored a string and rendered fields of
        // it, so the line read "undefined: done"; the note is an object now.
        services.note ? h(
          "div",
          { style: { ...S.mono, marginBottom: 10, fontSize: 11, color: C.dim } },
          `${services.note.action}: ${services.note.detail ?? "done"}`,
          services.note.kept?.length ? ` \xB7 kept: ${services.note.kept.join(" \xB7 ")}` : ""
        ) : null,
        services.rows.length === 0 ? h("div", { style: S.dim }, t2("servicesEmpty")) : h(
          "table",
          { style: S.table },
          h("thead", null, h("tr", null, [t2("model"), t2("portHint"), "image", ""].map((label) => h("th", { key: label, style: S.th }, label)))),
          h(
            "tbody",
            null,
            services.rows.map(
              (service) => h(
                "tr",
                { key: service.id },
                h(
                  "td",
                  { style: S.td },
                  h("div", { style: S.mono }, service.name),
                  h("div", { style: { ...S.dim, fontSize: 11 } }, service.dir || service.containerName || "")
                ),
                h("td", { style: S.td }, h("span", { style: S.mono }, service.ports || "\u2014")),
                h("td", { style: S.td }, h("span", { style: S.dim }, service.image || "\u2014")),
                h(
                  "td",
                  { style: { ...S.td, whiteSpace: "nowrap" } },
                  h("span", { style: { ...S.pill(service.running ? C.okc : C.dim), marginRight: 8 } }, service.running ? t2("runningState") : t2("stopped")),
                  h(
                    "button",
                    {
                      type: "button",
                      style: { ...S.btn, marginRight: 6 },
                      disabled: services.busy != null,
                      onClick: () => void actions2.serviceAct(service, service.running ? "stop" : "start")
                    },
                    service.running ? t2("stop") : t2("start")
                  ),
                  h(
                    "button",
                    { type: "button", className: "sd-btn", style: S.danger, disabled: services.busy != null, onClick: () => setServiceAsk(service) },
                    t2("remove")
                  )
                )
              )
            )
          )
        )
      )
    );
  }
  var SERVICES = {
    id: "services",
    needs: "tab.services",
    label: (t2) => t2("tabServices"),
    enter: (ctx) => ctx.actions.loadServices(),
    render: (ctx) => h(ServicesBody, { ctx })
  };

  // src/client/tabs/models.js
  function ModelsBody({ ctx }) {
    const { t: t2, actions: actions2 } = ctx;
    const models = useSlice("models");
    const deploy = useSlice("deploy");
    const ai = useSlice("ai");
    const status = useSlice("status").row;
    const section = sectionEl;
    const kv = kvRows;
    const setDeploy = (patch) => ctx.store.set("deploy", patch);
    const [deployAsk, setDeployAsk] = useState(false);
    const [deployName, setDeployName] = useState("");
    const [stopFirstAsk, setStopFirstAsk] = useState(true);
    const [delName, setDelName] = useState("");
    const [switchName, setSwitchName] = useState("");
    useEffect(() => {
      const job = deploy.job;
      if (!job || job.status !== "running") return void 0;
      const timer = window.setInterval(() => void actions2.pollDeployJobStatus(job.id), 5e3);
      return () => window.clearInterval(timer);
    }, [deploy.job]);
    useEffect(() => {
      const job = ai.job;
      if (!job || job.state !== "running") return void 0;
      const timer = window.setInterval(() => void actions2.pollAiTask(job), 3e3);
      return () => window.clearInterval(timer);
    }, [ai.job]);
    useEffect(() => {
      void actions2.loadDeployJobs();
    }, []);
    const llm = models.rows.filter((model) => model.kind !== "small");
    const switchTarget = models.switchAsk ? llm.find((model) => model.id === models.switchAsk) ?? null : null;
    const deployRepo = repoNameFromUrl(deploy.url);
    return h(
      "div",
      null,
      section(
        t2("addRecipe"),
        h("div", { style: { ...S.dim, marginBottom: 8 } }, t2("addRecipeHint")),
        deploy.note ? h("div", { style: { ...S.err, marginBottom: 6 } }, deploy.note) : null,
        h(Field, { label: t2("deployURL"), value: deploy.url, onChange: (url) => setDeploy({ url }) }),
        h(
          "div",
          { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
          h(
            "button",
            { type: "button", className: "sd-btn", style: S.btn, onClick: () => void actions2.checkPlan(), disabled: deploy.planBusy || !deploy.url.trim() },
            deploy.planBusy ? t2("deployChecking") : t2("check")
          ),
          h(
            "button",
            { type: "button", className: "sd-btn sd-btn-primary", style: S.primary, onClick: () => setDeployAsk(true), disabled: deploy.jobBusy || !deploy.url.trim() },
            deploy.jobBusy ? t2("deployRunning") : t2("deploy")
          ),
          h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              disabled: !deploy.url.trim(),
              onClick: async () => {
                setStopFirstAsk(true);
                if (!deploy.plan?.ok || deploy.plan?.url !== deploy.url) await actions2.checkPlan("llm");
                setDeployAsk(true);
              }
            },
            t2("aiDeploy")
          )
        ),
        ai.job ? h(
          "div",
          { style: { marginTop: 6, fontSize: 11.5, color: ai.job.state === "failed" || ai.job.state === "interrupted" ? C.bad : C.dim } },
          `\u540E\u53F0\u4EFB\u52A1\uFF1A${ai.job.task ?? "deploy"} \xB7 ${ai.job.state}${ai.job.error ? ` \xB7 ${ai.job.error}` : ""} \xB7 \u4F1A\u8BDD ${ai.job.sessionId} \xB7 ${ai.job.state === "interrupted" ? "\u5DF2\u4E2D\u65AD\uFF08\u5BBF\u4E3B\u91CD\u542F\uFF09\uFF0C\u91CD\u65B0\u90E8\u7F72" : "\u957F\u65F6\u95F4\u65E0\u8FDB\u5C55\u70B9\u300C\u67E5\u770B\u4F1A\u8BDD\u300D"}`,
          h(
            "button",
            { type: "button", className: "sd-btn", style: { ...S.btn, marginLeft: 8, padding: "2px 8px", fontSize: 11 }, onClick: () => ctx.uiWorkspace?.openSession?.(ai.job.sessionId) },
            "\u67E5\u770B\u4F1A\u8BDD"
          )
        ) : null,
        deployAsk ? (() => {
          const pre = deploy.plan?.preflight ?? null;
          const stopper = pre?.stopper ?? null;
          const memoryBlocked = Boolean(pre && !pre.ok && (pre.blockers ?? []).some((blocker) => blocker.includes("\u5185\u5B58")));
          return h(ConfirmGate, {
            t: t2,
            kind: "modelDeploy",
            detail: memoryBlocked && stopper ? `${deployRepo || deploy.url} \xB7 \u5185\u5B58\u4E0D\u8DB3\uFF1A\u786E\u8BA4\u540E\u5C06\u5148\u505C\u6389\u300C${stopper.model}\u300D\u518D\u90E8\u7F72\u65B0\u914D\u65B9\uFF0C\u671F\u95F4\u6A21\u578B\u4E0D\u53EF\u7528\u3002` : `${deployRepo || deploy.url} \xB7 \u90E8\u7F72\u4F1A\u62C9\u955C\u50CF\u4E0E\u6743\u91CD\u5E76\u505C\u6389\u540C\u7AEF\u53E3\u7684\u65E7\u914D\u65B9\u3002`,
            resourceName: deployRepo,
            value: deployName,
            onChange: setDeployName,
            extra: memoryBlocked && stopper ? h(
              "label",
              { style: { display: "flex", gap: 6, alignItems: "center", fontSize: 11.5 } },
              h("input", {
                type: "checkbox",
                checked: stopFirstAsk,
                onChange: (event) => setStopFirstAsk(event.target.checked)
              }),
              `\u505C\u6389\u300C${stopper.model || stopper.container}\u300D\u540E\u90E8\u7F72\uFF08\u671F\u95F4\u6A21\u578B\u4E0D\u53EF\u7528\uFF09`
            ) : null,
            onConfirm: (payload) => {
              setDeployAsk(false);
              setDeployName("");
              void actions2.startDeployJob({
                url: deploy.url,
                stopFirst: Boolean(memoryBlocked && stopper && stopFirstAsk),
                confirm: payload
              });
            },
            onCancel: () => setDeployAsk(false),
            busy: ai.job?.state === "running"
          });
        })() : null,
        deploy.plan ? h(
          "div",
          { style: { marginTop: 10 } },
          deploy.plan.ok ? kv([
            [t2("model"), deploy.plan.plan?.model],
            [t2("image"), deploy.plan.plan?.image],
            ["served", deploy.plan.plan?.servedModelName],
            [t2("portHint"), deploy.plan.plan?.port ? String(deploy.plan.plan.port) : null]
          ]) : h("div", { style: S.err }, deploy.plan.error ?? t2("error")),
          deploy.plan.preflight ? h(
            "div",
            { style: { marginTop: 6, fontSize: 11.5, color: deploy.plan.preflight.ok ? C.dim : C.bad } },
            [
              deploy.plan.preflight.ok ? t2("preflightOk") : t2("preflightBlocked"),
              ...deploy.plan.preflight.blockers ?? [],
              ...(deploy.plan.preflight.warnings ?? []).map((warning) => `\u26A0 ${warning}`)
            ].join(" \xB7 ")
          ) : null
        ) : null,
        deploy.job ? h(
          "div",
          { style: { marginTop: 10 } },
          h(
            "div",
            { style: { display: "flex", gap: 8, alignItems: "center", marginBottom: 4 } },
            h("span", { style: jobDot(deploy.job.state ?? deploy.job.status) }),
            h(
              "span",
              { style: S.mono },
              `${deploy.job.state ?? deploy.job.status ?? ""}${deploy.job.error ? ` \xB7 ${deploy.job.error}` : ""}${deploy.job.phase ? ` \xB7 ${deploy.job.phase}` : ""}`
            )
          ),
          (deploy.job.phases ?? []).length > 0 ? h(
            "div",
            { style: { marginBottom: 6 } },
            (deploy.job.phases ?? []).map(
              (phase) => h(
                "div",
                {
                  key: phase.name,
                  style: {
                    fontSize: 11.5,
                    color: phase.state === "failed" ? C.bad : phase.state === "done" ? C.okc : phase.state === "running" ? C.brand : C.dim
                  }
                },
                `${phase.name}: ${phase.state}${phase.detail ? ` \xB7 ${phase.detail}` : ""}`
              )
            )
          ) : stages(deploy.job.stages ?? [])
        ) : null
      ),
      section(
        t2("deployJobs"),
        (deploy.jobs ?? []).length === 0 ? h("div", { style: S.dim }, "\u6682\u65E0\u90E8\u7F72\u4F5C\u4E1A") : h(
          "div",
          null,
          (deploy.jobs ?? []).slice(0, 5).map(
            (job) => h(
              "div",
              { key: job.id, style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "4px 0", fontSize: 11.5 } },
              h("span", { style: S.pill(job.state === "done" ? C.okc : job.state === "failed" ? C.bad : C.warn) }, job.state),
              h("span", { style: S.mono }, `${job.id}`),
              h("span", { style: S.dim }, `${job.phase ?? ""}${job.error ? ` \xB7 ${job.error}` : ""}`),
              job.state === "running" ? h(
                "button",
                { type: "button", className: "sd-btn", style: { ...S.btn, padding: "2px 8px", fontSize: 11 }, onClick: () => void actions2.cancelDeployJob(job.id) },
                "\u5F3A\u5236\u505C\u6B62"
              ) : null,
              job.state === "failed" || job.state === "interrupted" ? h(
                "button",
                { type: "button", className: "sd-btn", style: { ...S.btn, padding: "2px 8px", fontSize: 11 }, onClick: () => void actions2.resumeDeployJob(job.id) },
                "\u7EE7\u7EED"
              ) : null,
              job.state === "failed" || job.state === "interrupted" || job.state === "cancelled" ? h(
                "button",
                { type: "button", className: "sd-btn", style: { ...S.btn, padding: "2px 8px", fontSize: 11 }, onClick: () => void actions2.cleanDeployJob(job.id) },
                "\u6E05\u7406\u6B8B\u7559"
              ) : null
            )
          )
        )
      ),
      section(
        t2("tabModels"),
        h("div", { style: { ...S.dim, marginBottom: 10 } }, t2("modelsHint")),
        models.error ? h("div", { style: S.err }, `${t2("error")}: ${models.error}`) : null,
        switchTarget ? h(ConfirmGate, {
          t: t2,
          kind: "modelSwitch",
          detail: `\u6B63\u5728\u8FD0\u884C\u7684\u5F15\u64CE\u4F1A\u88AB\u505C\u6B62\uFF0C\u7136\u540E\u542F\u52A8\u300C${modelDisplayName(switchTarget)}\u300D\uFF0C\u671F\u95F4\u6A21\u578B\u4E0D\u53EF\u7528\u3002`,
          resourceName: modelDisplayName(switchTarget),
          value: switchName,
          onChange: setSwitchName,
          onConfirm: (payload) => {
            setSwitchName("");
            ctx.store.set("models", { switchAsk: null });
            void actions2.switchModel(switchTarget, payload);
          },
          onCancel: () => {
            setSwitchName("");
            ctx.store.set("models", { switchAsk: null });
          },
          busy: models.switchJob?.state === "running"
        }) : null,
        models.busy && models.rows.length === 0 ? h("div", { style: S.dim }, t2("loading")) : models.rows.length === 0 ? h(
          "div",
          null,
          h("div", { style: S.dim }, `${t2("modelsEmpty")}${status?.host?.alias ? ` (${t2("host")}: ${status.host.alias})` : ""}`),
          h(
            "div",
            { style: { marginTop: 8 } },
            h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => void actions2.loadModels(), disabled: models.busy }, t2("refresh"))
          )
        ) : h(ModelRows, {
          models: llm.map((model) => {
            const slug = String(model.dir ?? "").split("/").filter(Boolean).slice(-2)[0] ?? "";
            return { ...model, deployJob: (deploy.jobs ?? []).find((job) => job.slug === slug) ?? null };
          }),
          t: t2,
          switchAsk: models.switchAsk,
          setSwitchAsk: (id) => ctx.store.set("models", { switchAsk: id }),
          busy: models.switchJob?.state === "running" || models.delJob?.state === "running",
          onSwitch: (model) => actions2.switchModel(model),
          delAsk: models.delAsk,
          onDelete: (model) => actions2.askDelete(model),
          onUpdate: (model, restart) => void actions2.startAiTask(
            buildUpdateAiPrompt(model, { restart }),
            `\u66F4\u65B0 ${model.servedModelName ?? model.id}`,
            "update"
          ),
          updateBusy: models.updateJob?.state === "running" ? models.updateJob.modelId : null,
          capsOf: (model) => status?.capabilities && status?.endpoint?.model === model.servedModelName ? status.capabilities.modalities : null
        })
      ),
      models.updateJob ? section(
        t2("update"),
        h(
          "div",
          { style: { display: "flex", gap: 8, alignItems: "center", marginBottom: 6 } },
          h("span", { style: jobDot(models.updateJob.state) }),
          h(
            "span",
            { style: S.mono },
            models.updateJob.state === "running" ? t2("updateRunning") : `${models.updateJob.state}${models.updateJob.error ? ` \xB7 ${models.updateJob.error}` : ""}`
          )
        ),
        stages(models.updateJob.stages, 200),
        models.updateJob.result?.needsRestart && models.updateJob.state === "done" ? h(
          "div",
          { style: { display: "flex", gap: 8, alignItems: "center", marginTop: 8 } },
          h("span", { style: { color: C.warn } }, "start.sh / compose changed \u2014 restart to take effect"),
          h(
            "button",
            {
              type: "button",
              style: S.primary,
              onClick: () => {
                const model = models.rows.find((row) => row.id === models.updateJob.modelId);
                if (model) void actions2.updateModel(model, true);
              }
            },
            t2("updateRestart")
          )
        ) : null
      ) : null,
      models.delPlan && models.delPlan.ok ? section(
        t2("removePlanTitle"),
        h("div", { style: { ...S.dim, marginBottom: 6 } }, `${models.delPlan.model?.servedModelName ?? models.delPlan.model?.id ?? ""} \xB7 ${models.delPlan.model?.dir ?? ""}`),
        h(
          "table",
          { style: S.table },
          h("thead", null, h("tr", null, ["", "target", t2("result")].map((label) => h("th", { key: label, style: S.th }, label)))),
          h(
            "tbody",
            null,
            (models.delPlan.targets ?? []).map(
              (target) => h(
                "tr",
                { key: target.kind },
                h("td", { style: S.td }, h("span", { style: { ...S.pill(target.removes ? C.bad : C.dim) } }, target.removes ? t2("remove") : t2("kept"))),
                h("td", { style: S.td }, h("div", { style: S.mono }, target.label), h("div", { style: { ...S.dim, fontSize: 11 } }, target.kind)),
                h("td", { style: S.td }, h("span", { style: S.dim }, target.detail))
              )
            )
          )
        ),
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 6, marginTop: 10 } },
          h("div", { style: { ...S.dim, fontSize: 11.5 } }, `${t2("confirmTypeName")}: ${modelDisplayName(models.delPlan.model)}`),
          h("input", {
            type: "text",
            className: "sd-input",
            value: delName,
            placeholder: modelDisplayName(models.delPlan.model),
            onChange: (event) => setDelName(event.target.value),
            style: { ...S.input, fontFamily: "ui-monospace, monospace" }
          }),
          h(
            "div",
            { style: { display: "flex", gap: 8 } },
            h(
              "button",
              {
                type: "button",
                className: "sd-btn",
                style: S.danger,
                disabled: models.delJob?.state === "running" || delName.trim() !== modelDisplayName(models.delPlan.model),
                onClick: () => {
                  const target = models.rows.find((row) => row.id === models.delAsk) ?? {};
                  setDelName("");
                  void actions2.deleteModel(target, { confirm: true, confirmName: delName.trim() });
                }
              },
              models.delJob?.state === "running" ? t2("removing") : t2("removeConfirm")
            ),
            h(
              "button",
              {
                type: "button",
                className: "sd-btn",
                style: S.btn,
                onClick: () => {
                  setDelName("");
                  ctx.store.set("models", { delPlan: null, delAsk: null, delJob: null });
                }
              },
              t2("close")
            )
          )
        ),
        models.delJob ? h(
          "div",
          { style: { marginTop: 8 } },
          h("div", { style: S.mono }, `${models.delJob.state}${models.delJob.error ? ` \xB7 ${models.delJob.error}` : ""}`),
          stages(models.delJob.stages, 200)
        ) : null
      ) : null,
      models.debug ? h("div", { style: { ...S.mono, color: C.dim, marginTop: 10, fontSize: 11, overflowWrap: "anywhere" } }, models.debug) : null,
      models.switchJob ? section(
        t2("result"),
        h(
          "div",
          { style: { display: "flex", gap: 8, alignItems: "center", marginBottom: 6 } },
          h("span", { style: S.dot(models.switchJob.state !== "failed") }),
          h(
            "span",
            { style: S.mono },
            models.switchJob.state === "running" ? t2("switching") : `${models.switchJob.state}${models.switchJob.error ? ` \xB7 ${models.switchJob.error}` : ""}`
          )
        ),
        stages(models.switchJob.stages)
      ) : null
    );
  }
  var MODELS = {
    id: "models",
    needs: "menu.models",
    label: (t2) => t2("tabModels"),
    /** The list is live: re-read it on entry instead of showing the last visit. */
    enter: (ctx) => {
      void ctx.actions.loadModels();
      void ctx.actions.loadServices();
    },
    // 0.50.0: large and small models are one menu; the small-model list (formerly
    // the services tab) is appended below the recipes.
    render: (ctx) => h("div", null, h(ModelsBody, { ctx }), h("div", { style: { marginTop: 14 } }, SERVICES.render(ctx)))
  };

  // src/client/commentsUi.js
  function CommentsThread({ targetType, targetId, comments = [], t: t2, actions: actions2 }) {
    const [draft, setDraft] = useState("");
    const [busy, setBusy] = useState(false);
    const submit = async () => {
      const text = draft.trim();
      if (!text || busy) return;
      setBusy(true);
      try {
        const res = await actions2.addComment(targetType, targetId, text);
        if (res?.ok) setDraft("");
      } finally {
        setBusy(false);
      }
    };
    return h(
      "div",
      {
        style: {
          marginTop: 6,
          paddingTop: 6,
          borderTop: `1px solid ${C.line}`,
          display: "flex",
          flexDirection: "column",
          gap: 4
        }
      },
      h("div", { style: { fontSize: 11, fontWeight: 600, color: C.dim } }, `${t2("commentsTitle")} (${comments.length})`),
      comments.length > 0 ? h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 3 } },
        comments.map(
          (c) => h(
            "div",
            { key: c.id, style: { fontSize: 11.5, color: C.text, display: "flex", gap: 6, alignItems: "baseline" } },
            h("span", { style: { ...S.mono, fontWeight: 600, color: C.dim, flexShrink: 0 } }, c.author),
            h("span", { style: { flex: 1, overflowWrap: "anywhere" } }, c.content)
          )
        )
      ) : null,
      h(
        "div",
        { style: { display: "flex", gap: 6, alignItems: "center" } },
        h("input", {
          type: "text",
          className: "sd-input",
          value: draft,
          placeholder: t2("commentPlaceholder"),
          onChange: (e) => setDraft(e.target.value),
          onKeyDown: (e) => {
            if (e.key === "Enter") {
              e.preventDefault?.();
              void submit();
            }
          },
          style: { ...S.input, flex: 1, padding: "3px 8px", fontSize: 11.5 }
        }),
        h(
          "button",
          {
            type: "button",
            className: "sd-btn",
            style: { ...S.btn, padding: "3px 8px", fontSize: 11.5 },
            disabled: busy || !draft.trim(),
            onClick: () => void submit()
          },
          t2("commentSend")
        )
      )
    );
  }
  function FeishuWebhookCard({ title, hint, entry, projectId = null, projectName = "", notifyState, t: t2, actions: actions2 }) {
    const [webhook, setWebhook] = useState("");
    const [secret, setSecret] = useState("");
    const [enabled, setEnabled] = useState(Boolean(entry?.enabled));
    const configured = Boolean(entry?.configured);
    return h(Card, {
      title,
      badge: h("span", { style: S.pill(configured && entry?.enabled ? C.okc : C.dim) }, configured ? `${t2("feishuConfigured")}${entry?.maskedUrl ? ` \xB7 ${entry.maskedUrl}` : ""}` : t2("feishuNotConfigured")),
      description: hint || null,
      children: [
        h(
          "div",
          { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" } },
          h("input", {
            type: "text",
            className: "sd-input",
            value: webhook,
            placeholder: t2("feishuWebhookUrl"),
            onChange: (e) => setWebhook(e.target.value),
            style: { ...S.input, flex: "2 1 220px", fontSize: 12 }
          }),
          h("input", {
            type: "password",
            className: "sd-input",
            value: secret,
            placeholder: t2("feishuSecret"),
            onChange: (e) => setSecret(e.target.value),
            style: { ...S.input, flex: "1 1 140px", fontSize: 12 }
          }),
          h(
            "label",
            { style: { display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: C.text, cursor: "pointer" } },
            h("input", { type: "checkbox", checked: enabled, onChange: (e) => setEnabled(e.target.checked) }),
            t2("feishuEnabled")
          )
        ),
        notifyState?.note ? h("div", { style: { fontSize: 12, color: notifyState.note.tone === "ok" ? C.okc : C.bad } }, notifyState.note.text) : null
      ],
      footer: h(
        "div",
        { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
        h(
          "button",
          {
            type: "button",
            className: "sd-btn sd-btn-primary",
            style: S.primary,
            disabled: Boolean(notifyState?.busy),
            onClick: async () => {
              const res = await actions2.saveNotifyConfig({
                ...projectId ? { project_id: projectId } : {},
                ...webhook.trim() ? { webhook: webhook.trim() } : {},
                ...secret.trim() ? { secret: secret.trim() } : {},
                enabled
              });
              if (res?.ok) {
                setWebhook("");
                setSecret("");
              }
            }
          },
          t2("feishuSave")
        ),
        configured ? h(
          "button",
          {
            type: "button",
            className: "sd-btn",
            style: S.btn,
            disabled: Boolean(notifyState?.busy),
            onClick: () => void actions2.testNotifyWebhook(projectId, projectName)
          },
          t2("feishuTest")
        ) : null,
        configured ? h(
          "button",
          {
            type: "button",
            className: "sd-btn",
            style: S.btn,
            disabled: Boolean(notifyState?.busy),
            onClick: () => void actions2.deleteNotifyConfig(projectId)
          },
          t2("feishuClear")
        ) : null
      )
    });
  }

  // src/client/tabs/todos.js
  var priorityTone = (priority) => priority === "high" ? C.bad : priority === "low" ? C.tertiary : C.dim;
  var priorityText = (priority, t2) => priority === "high" ? t2("todoPriorityHigh") : priority === "low" ? t2("todoPriorityLow") : t2("todoPriorityNormal");
  var statusTone = (status) => status === "done" ? C.okc : status === "in_progress" ? C.brand : C.dim;
  var statusText = (status, t2) => status === "done" ? t2("todoStatusDone") : status === "in_progress" ? t2("todoStatusInProgress") : t2("todoStatusOpen");
  var formatStamp = (sec) => {
    if (!sec) return "";
    try {
      return new Date(sec * 1e3).toLocaleString();
    } catch {
      return "";
    }
  };
  var formatSize = (bytes) => {
    const n = Number(bytes ?? 0);
    if (n < 1024) return `${n}B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
    return `${(n / (1024 * 1024)).toFixed(1)}MB`;
  };
  function segStyle(active) {
    return {
      ...S.btn,
      padding: "4px 10px",
      fontSize: 12,
      ...active ? { borderColor: C.brand, color: C.text, background: C.layer2, fontWeight: 600 } : null
    };
  }
  function visibleProjects(todos, viewer) {
    const all = todos.projects ?? [];
    if (!viewer?.member) return all;
    const me = todos.summary?.username;
    if (!me) return all;
    return all.filter((p) => (p.members ?? []).some((m) => m.username === me));
  }
  function memberOptions(todos, projectId = "") {
    if (projectId) {
      const proj = (todos.projects ?? []).find((p) => String(p.id) === String(projectId));
      if (proj && Array.isArray(proj.members)) {
        return proj.members.map((entry) => ({
          username: entry.username,
          label: entry.note ? `${entry.username}\uFF08${entry.note}\uFF09` : entry.username
        }));
      }
    }
    const dir = Array.isArray(todos.directory) && todos.directory.length > 0 ? todos.directory : (todos.members ?? []).map((name) => ({ username: name, note: "" }));
    return dir.map((entry) => ({
      username: entry.username,
      label: entry.note ? `${entry.username}\uFF08${entry.note}\uFF09` : entry.username
    }));
  }
  function AttachmentList({ attachments, canDeleteAtt, saving, t: t2, actions: actions2 }) {
    const list = Array.isArray(attachments) ? attachments : [];
    if (list.length === 0) return null;
    return h(
      "div",
      { style: { display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" } },
      list.map(
        (att) => h(
          "span",
          {
            key: att.id,
            style: {
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "3px 8px",
              borderRadius: 6,
              border: `1px solid ${C.line}`,
              background: C.layer1,
              fontSize: 11.5,
              color: C.text
            }
          },
          h(
            "a",
            {
              href: `/spark-dash/api/todos/attachments/download?id=${encodeURIComponent(att.id)}`,
              download: att.filename,
              style: { color: C.brand, textDecoration: "none", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
              title: `${att.filename} (${formatSize(att.size)})`
            },
            `\u{1F4CE} ${att.filename}`
          ),
          h("span", { className: "sd-num", style: { color: C.tertiary, fontSize: 11 } }, formatSize(att.size)),
          canDeleteAtt(att) ? h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              disabled: saving,
              onClick: () => void actions2.deleteTodoAttachment(att.id),
              style: { ...S.btn, padding: "1px 6px", fontSize: 10.5 }
            },
            t2("todoRemoveAttachment")
          ) : null
        )
      )
    );
  }
  function IncomingTransfersBanner({ transfers, t: t2, saving, actions: actions2 }) {
    const list = Array.isArray(transfers) ? transfers : [];
    const [rejectId, setRejectId] = useState(null);
    const [rejectNote, setRejectNote] = useState("");
    if (list.length === 0) return null;
    return h(
      Card,
      {
        title: `${t2("todoTransferIncomingTitle")} (${list.length})`,
        style: { marginBottom: 12, borderColor: C.warn },
        children: list.map(
          (item) => h(
            "div",
            {
              key: item.id,
              style: {
                padding: "8px 10px",
                borderRadius: 8,
                border: `1px solid ${C.line}`,
                background: C.layer2,
                display: "flex",
                flexDirection: "column",
                gap: 6
              }
            },
            h(
              "div",
              { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" } },
              h(
                "div",
                { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", flex: "1 1 220px" } },
                h("span", { style: { fontSize: 13, fontWeight: 600, color: C.text } }, item.title),
                item.project_name ? h("span", { style: S.pill(C.brand) }, item.project_name) : null,
                h("span", { style: S.pill(C.warn) }, `${item.transfer_by || item.assignee} \u2192 ${item.transfer_to}`)
              ),
              h(
                "div",
                { style: { display: "flex", gap: 6, flex: "none" } },
                h(
                  "button",
                  {
                    type: "button",
                    className: "sd-btn sd-btn-primary",
                    style: S.primary,
                    disabled: saving,
                    onClick: () => void actions2.acceptTodoTransfer(item.id)
                  },
                  t2("todoTransferAccept")
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: "sd-btn",
                    style: S.btn,
                    disabled: saving,
                    onClick: () => {
                      if (rejectId === item.id) {
                        void actions2.rejectTodoTransfer(item.id, rejectNote);
                        setRejectId(null);
                        setRejectNote("");
                      } else {
                        setRejectId(item.id);
                        setRejectNote("");
                      }
                    }
                  },
                  t2("todoTransferReject")
                )
              )
            ),
            item.transfer_note ? h("div", { style: { fontSize: 12, color: C.dim } }, `${t2("todoTransferNote")}: ${item.transfer_note}`) : null,
            (item.attachments ?? []).length > 0 ? h(AttachmentList, { attachments: item.attachments, canDeleteAtt: () => false, saving, t: t2, actions: actions2 }) : null,
            rejectId === item.id ? h(
              "div",
              { style: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" } },
              h("input", {
                type: "text",
                className: "sd-input",
                placeholder: t2("todoTransferRejectNote"),
                value: rejectNote,
                onChange: (event) => setRejectNote(event.target.value),
                style: { ...S.input, flex: "1 1 200px", fontSize: 12 }
              }),
              h(
                "button",
                {
                  type: "button",
                  className: "sd-btn",
                  style: S.danger,
                  disabled: saving,
                  onClick: () => {
                    void actions2.rejectTodoTransfer(item.id, rejectNote);
                    setRejectId(null);
                    setRejectNote("");
                  }
                },
                t2("todoTransferReject")
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "sd-btn",
                  style: S.btn,
                  onClick: () => {
                    setRejectId(null);
                    setRejectNote("");
                  }
                },
                t2("cancel")
              )
            ) : null
          )
        )
      }
    );
  }
  function TodoDraftsPreview({ t: t2, todos, projects, actions: actions2 }) {
    const drafts = todos.drafts ?? [];
    if (drafts.length === 0) return null;
    const activeProjects = (projects ?? []).filter((p) => p.status !== "archived");
    const needsProjectDecision = activeProjects.length > 0;
    const isDraftProjectDecided = (d) => !needsProjectDecision || Boolean(String(d.project_id ?? "").trim());
    const allReady = drafts.every(
      (d) => String(d.title ?? "").trim() && String(d.assignee ?? "").trim() && isDraftProjectDecided(d)
    );
    return h(
      Card,
      {
        title: `${t2("todoDraftsTitle")} (${drafts.length})`,
        style: { marginBottom: 12 },
        children: drafts.map((draft, idx) => {
          const members = memberOptions(todos, draft.project_id && draft.project_id !== "none" ? draft.project_id : "");
          const projectUndecided = !isDraftProjectDecided(draft);
          const hasIssue = projectUndecided || (draft.issues ?? []).length > 0 || Boolean(draft.error) || !String(draft.title ?? "").trim() || !String(draft.assignee ?? "").trim();
          return h(
            "div",
            {
              key: draft._key ?? idx,
              style: {
                padding: "8px 10px",
                borderRadius: 8,
                border: `1px solid ${hasIssue ? C.warn : C.line}`,
                background: C.layer2,
                display: "flex",
                flexDirection: "column",
                gap: 6
              }
            },
            h(
              "div",
              { style: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" } },
              h("input", {
                type: "text",
                className: "sd-input",
                placeholder: t2("todoTitle"),
                value: draft.title ?? "",
                onChange: (event) => actions2.updateTodoDraft(idx, { title: event.target.value }),
                style: { ...S.input, flex: "1 1 220px", minWidth: 160, fontWeight: 600 }
              }),
              h(
                "button",
                {
                  type: "button",
                  className: "sd-btn",
                  style: S.btn,
                  disabled: Boolean(todos.publishingDrafts),
                  onClick: () => actions2.removeTodoDraft(idx)
                },
                t2("todoDraftRemove")
              )
            ),
            h(
              "div",
              { style: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" } },
              activeProjects.length > 0 ? h(
                "select",
                {
                  className: "sd-input",
                  "aria-label": t2("todoProject"),
                  value: draft.project_id ?? "",
                  onChange: (event) => actions2.updateTodoDraft(idx, { project_id: event.target.value }),
                  style: { ...S.input, width: "auto", minWidth: 160, ...projectUndecided ? { borderColor: C.warn } : null }
                },
                h("option", { value: "" }, t2("todoDraftSelectProject")),
                h("option", { value: "none" }, t2("todoProjectUnlinkedOffice")),
                activeProjects.map((p) => h("option", { key: p.id, value: String(p.id) }, p.name))
              ) : null,
              h(
                "select",
                {
                  className: "sd-input",
                  "aria-label": t2("todoAssignee"),
                  value: draft.assignee ?? "",
                  onChange: (event) => actions2.updateTodoDraft(idx, { assignee: event.target.value }),
                  style: { ...S.input, width: "auto", minWidth: 130, ...!draft.assignee ? { borderColor: C.bad } : null }
                },
                h("option", { value: "" }, t2("todoDraftSelectAssignee")),
                members.map((m) => h("option", { key: m.username, value: m.username }, m.label))
              ),
              h(
                "select",
                {
                  className: "sd-input",
                  "aria-label": t2("todoPriority"),
                  value: draft.priority ?? "normal",
                  onChange: (event) => actions2.updateTodoDraft(idx, { priority: event.target.value }),
                  style: { ...S.input, width: "auto", minWidth: 90 }
                },
                h("option", { value: "high" }, t2("todoPriorityHigh")),
                h("option", { value: "normal" }, t2("todoPriorityNormal")),
                h("option", { value: "low" }, t2("todoPriorityLow"))
              ),
              h("input", {
                type: "date",
                className: "sd-input",
                "aria-label": t2("todoDueDate"),
                value: draft.due_date ?? "",
                onChange: (event) => actions2.updateTodoDraft(idx, { due_date: event.target.value }),
                style: { ...S.input, width: "auto", minWidth: 135 }
              })
            ),
            h("input", {
              type: "text",
              className: "sd-input",
              placeholder: t2("todoDescription"),
              value: draft.description ?? "",
              onChange: (event) => actions2.updateTodoDraft(idx, { description: event.target.value }),
              style: { ...S.input, fontSize: 12 }
            }),
            projectUndecided ? h("div", { style: { fontSize: 11.5, color: C.warn } }, `\u26A0 ${t2("todoDraftProjectRequired")}`) : null,
            (draft.issues ?? []).map((msg, i) => h("div", { key: i, style: { fontSize: 11.5, color: C.warn } }, `\u26A0 ${msg}`)),
            draft.error ? h("div", { style: S.err }, draft.error) : null
          );
        }),
        footer: [
          h(
            "button",
            {
              key: "pub",
              type: "button",
              className: "sd-btn sd-btn-primary",
              style: S.primary,
              disabled: !allReady || Boolean(todos.publishingDrafts),
              onClick: () => void actions2.publishTodoDrafts()
            },
            todos.publishingDrafts ? t2("todoDraftPublishing") : `${t2("todoDraftPublish")} (${drafts.length})`
          ),
          h(
            "button",
            {
              key: "clr",
              type: "button",
              className: "sd-btn",
              style: S.btn,
              disabled: Boolean(todos.publishingDrafts),
              onClick: () => actions2.clearTodoDrafts()
            },
            t2("todoDraftClear")
          )
        ]
      }
    );
  }
  function TodoNlBar({ t: t2, todos, actions: actions2 }) {
    const canParse = Boolean(String(todos.nlText ?? "").trim()) && !todos.nlBusy;
    return h(
      Card,
      {
        style: { marginBottom: 12 },
        children: [
          h(
            "div",
            { style: { display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" } },
            h("textarea", {
              rows: 2,
              className: "sd-input",
              placeholder: t2("todoNlPlaceholder"),
              value: todos.nlText ?? "",
              onChange: (event) => actions2.setTodoNlText(event.target.value),
              onKeyDown: (event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey || !event.shiftKey)) {
                  event.preventDefault();
                  if (canParse) void actions2.parseTodoNl();
                }
              },
              style: { ...S.input, flex: "1 1 320px", minWidth: 220, resize: "vertical", lineHeight: 1.5 }
            }),
            h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 6, flex: "none" } },
              h(
                "button",
                {
                  type: "button",
                  className: "sd-btn sd-btn-primary",
                  style: S.primary,
                  disabled: !canParse,
                  onClick: () => void actions2.parseTodoNl()
                },
                todos.nlBusy ? t2("todoNlParsing") : t2("todoNlParse")
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "sd-btn",
                  style: S.btn,
                  onClick: () => todos.composerOpen ? actions2.closeTodoComposer() : actions2.openTodoComposer(null)
                },
                t2("todoManualToggle")
              )
            )
          ),
          todos.nlError ? h(
            "div",
            { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
            h("span", { style: S.err }, todos.nlError),
            h(
              "button",
              {
                type: "button",
                className: "sd-btn",
                style: { ...S.btn, padding: "2px 8px", fontSize: 11.5 },
                onClick: () => actions2.openTodoComposer(null)
              },
              t2("todoSwitchManual")
            )
          ) : null
        ]
      }
    );
  }
  function TodoComposer({ t: t2, todos, projects, actions: actions2 }) {
    const form = todos.form;
    const activeProjects = (projects ?? []).filter((p) => p.status !== "archived");
    const members = memberOptions(todos, form.project_id);
    const canSubmit = Boolean(String(form.title ?? "").trim()) && Boolean(String(form.assignee ?? "").trim()) && !todos.saving;
    return h(
      Card,
      {
        title: form.id ? t2("todoEdit") : t2("todoNew"),
        style: { marginBottom: 12 },
        children: [
          h(Field, {
            label: t2("todoTitle"),
            value: form.title,
            onChange: (value) => actions2.setTodoForm({ title: value })
          }),
          h(
            "div",
            { style: { display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" } },
            activeProjects.length > 0 ? h(
              "label",
              { style: { ...S.field, flex: "1 1 160px", minWidth: 140, marginBottom: 8 } },
              h("span", { style: S.label }, t2("todoProject")),
              h(
                "select",
                {
                  className: "sd-input",
                  style: S.input,
                  value: form.project_id ?? "",
                  onChange: (event) => actions2.setTodoForm({ project_id: event.target.value })
                },
                h("option", { value: "" }, t2("todoProjectNone")),
                activeProjects.map(
                  (p) => h("option", { key: p.id, value: String(p.id) }, p.org_name ? `${p.name}\uFF08${p.org_name}\uFF09` : p.name)
                )
              )
            ) : null,
            h(
              "label",
              { style: { ...S.field, flex: "1 1 150px", minWidth: 140, marginBottom: 8 } },
              h("span", { style: S.label }, t2("todoAssignee")),
              members.length === 0 ? h("div", { style: S.dim }, t2("todoNoMembers")) : h(
                "select",
                {
                  className: "sd-input",
                  style: S.input,
                  value: form.assignee ?? "",
                  onChange: (event) => actions2.setTodoForm({ assignee: event.target.value })
                },
                members.map((m) => h("option", { key: m.username, value: m.username }, m.label))
              )
            ),
            h(
              "label",
              { style: { ...S.field, flex: "0 1 130px", minWidth: 110, marginBottom: 8 } },
              h("span", { style: S.label }, t2("todoPriority")),
              h(
                "select",
                {
                  className: "sd-input",
                  style: S.input,
                  value: form.priority ?? "normal",
                  onChange: (event) => actions2.setTodoForm({ priority: event.target.value })
                },
                h("option", { value: "high" }, t2("todoPriorityHigh")),
                h("option", { value: "normal" }, t2("todoPriorityNormal")),
                h("option", { value: "low" }, t2("todoPriorityLow"))
              )
            ),
            h(
              "label",
              { style: { ...S.field, flex: "0 1 160px", minWidth: 140, marginBottom: 8 } },
              h("span", { style: S.label }, t2("todoDueDate")),
              h("input", {
                type: "date",
                className: "sd-input",
                style: S.input,
                value: form.due_date ?? "",
                onChange: (event) => actions2.setTodoForm({ due_date: event.target.value })
              })
            )
          ),
          h(
            "label",
            { style: { ...S.field, maxWidth: "100%", marginBottom: 6 } },
            h("span", { style: S.label }, t2("todoDescription")),
            h("textarea", {
              rows: 3,
              className: "sd-input",
              style: { ...S.input, resize: "vertical" },
              value: form.description ?? "",
              onChange: (event) => actions2.setTodoForm({ description: event.target.value })
            })
          )
        ],
        footer: [
          h(
            "button",
            {
              key: "save",
              type: "button",
              className: "sd-btn sd-btn-primary",
              style: S.primary,
              disabled: !canSubmit,
              onClick: () => void actions2.saveTodo()
            },
            form.id ? t2("todoSave") : t2("todoCreate")
          ),
          h(
            "button",
            {
              key: "cancel",
              type: "button",
              className: "sd-btn",
              style: S.btn,
              onClick: () => actions2.closeTodoComposer()
            },
            t2("cancel")
          )
        ]
      }
    );
  }
  function TodoRow({ todo, me, t: t2, members, saving, expanded, onToggleExpand, askDelete, onAskDelete, onConfirmDelete, actions: actions2, uiWorkspace, closePanel }) {
    const [replyOpen, setReplyOpen] = useState(false);
    const [replyDraft, setReplyDraft] = useState(todo.reply_text ?? "");
    const [transferOpen, setTransferOpen] = useState(false);
    const [transferTo, setTransferTo] = useState("");
    const [transferNote, setTransferNote] = useState("");
    const [aiToast, setAiToast] = useState("");
    const done = todo.status === "done";
    const attachments = Array.isArray(todo.attachments) ? todo.attachments : [];
    const hasOwnReply = Boolean(todo.reply_text || todo.reply_summary || attachments.length > 0);
    const canCompleteNow = Boolean(String(replyDraft ?? "").trim()) || attachments.length > 0;
    const canDeleteAtt = (att) => !done && (att.uploaded_by === me || todo.canEdit) || Boolean(todo.canEdit);
    const transferCandidates = (members ?? []).filter(
      (m) => m.username !== todo.assignee && (todo.canEdit || m.username !== todo.creator)
    );
    const openReplyBox = () => {
      setReplyDraft(todo.reply_text ?? "");
      setTransferOpen(false);
      setReplyOpen((v) => !v);
    };
    const openTransferBox = () => {
      setReplyOpen(false);
      setTransferTo(transferCandidates[0]?.username ?? "");
      setTransferNote("");
      setTransferOpen((v) => !v);
    };
    const submitReply = async (mode) => {
      if (mode === "complete" && !canCompleteNow) return;
      const ok = await actions2.submitTodoReply(todo.id, replyDraft, mode);
      if (ok) setReplyOpen(false);
    };
    const submitTransfer = async () => {
      if (!transferTo) return;
      const ok = await actions2.transferTodo(todo.id, transferTo, transferNote);
      if (ok) setTransferOpen(false);
    };
    return h(
      "div",
      {
        className: "sd-card",
        style: {
          border: `1px solid ${todo.overdue ? C.bad : C.line2}`,
          borderRadius: 10,
          padding: "10px 12px",
          background: C.layer1,
          display: "flex",
          flexDirection: "column",
          gap: 6
        }
      },
      h(
        "div",
        { style: { display: "flex", alignItems: "flex-start", gap: 10, flexWrap: "wrap" } },
        h(
          "div",
          { style: { flex: "1 1 260px", minWidth: 0 } },
          h(
            "div",
            { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
            h(
              "button",
              {
                type: "button",
                onClick: onToggleExpand,
                style: {
                  border: "none",
                  background: "transparent",
                  padding: 0,
                  font: "inherit",
                  fontSize: 13,
                  fontWeight: 600,
                  color: done ? C.dim : C.text,
                  textDecoration: done ? "line-through" : "none",
                  textAlign: "left",
                  cursor: "pointer",
                  overflowWrap: "anywhere"
                }
              },
              todo.title
            ),
            todo.project_name ? h("span", { style: S.pill(C.brand), title: todo.org_name ? `${todo.org_name} \xB7 ${todo.project_name}` : todo.project_name }, todo.project_name) : null,
            h("span", { style: S.pill(statusTone(todo.status)) }, statusText(todo.status, t2)),
            h("span", { style: S.pill(priorityTone(todo.priority)) }, priorityText(todo.priority, t2)),
            todo.overdue ? h("span", { style: S.pill(C.bad) }, t2("todoOverdue")) : null,
            todo.transfer_to ? h("span", { style: S.pill(C.warn) }, `${t2("todoTransferPending")} ${todo.transfer_to}`) : null,
            !todo.transfer_to && todo.transfer_rejected_by ? h(
              "span",
              { style: S.pill(C.dim) },
              `${todo.transfer_rejected_by} ${t2("todoTransferRejectedBy")}${todo.transfer_reject_note ? `\uFF1A${todo.transfer_reject_note}` : ""}`
            ) : null,
            todo.synced_ref ? h("span", { style: S.pill(C.dim) }, `${t2("todoSyncedBadge")} ${todo.synced_ref}`) : null
          ),
          h(
            "div",
            { style: { display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4, fontSize: 11.5, color: C.dim } },
            h("span", null, `${t2("todoAssignee")}: ${todo.assignee}`),
            h("span", null, `${t2("todoCreator")}: ${todo.creator}`),
            todo.project_name ? h("span", null, `${t2("todoProject")}: ${todo.project_name}`) : null,
            todo.due_date ? h(
              "span",
              { className: "sd-num", style: { color: todo.overdue ? C.bad : C.dim, fontWeight: todo.overdue ? 600 : 400 } },
              `${t2("todoDueDate").replace(/（.*?）|\(.*?\)/g, "").trim()}: ${todo.due_date}`
            ) : null
          )
        ),
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", flex: "none" } },
          todo.canReply ? h(
            "button",
            {
              type: "button",
              className: !done ? "sd-btn sd-btn-primary" : "sd-btn",
              style: !done ? S.primary : S.btn,
              disabled: saving,
              onClick: openReplyBox
            },
            done || hasOwnReply ? t2("todoReplyEdit") : t2("todoReplyAction")
          ) : null,
          h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              onClick: async () => {
                const res = await handOffToAi({ prompt: buildTodoAiPrompt(todo), uiWorkspace, closePanel });
                if (res?.mode === "clipboard") setAiToast(t2("sendToAiCopied"));
              }
            },
            t2("sendToAi")
          ),
          todo.canTransfer && transferCandidates.length > 0 ? h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              disabled: saving,
              onClick: openTransferBox
            },
            t2("todoTransferAction")
          ) : null,
          todo.canCancelTransfer ? h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              disabled: saving,
              onClick: () => void actions2.cancelTodoTransfer(todo.id)
            },
            t2("todoTransferCancel")
          ) : null,
          todo.canReopen ? h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              disabled: saving,
              onClick: () => void actions2.updateTodoStatus(todo.id, "open")
            },
            t2("todoReopen")
          ) : null,
          todo.canEdit ? h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              disabled: saving,
              onClick: () => actions2.openTodoComposer(todo)
            },
            t2("todoEdit")
          ) : null,
          todo.canDelete ? h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: askDelete ? S.danger : S.btn,
              disabled: saving,
              onClick: onAskDelete
            },
            askDelete ? t2("todoDeleteConfirm") : t2("todoDelete")
          ) : null
        )
      ),
      askDelete ? h(ConfirmGate, {
        t: t2,
        kind: "todoDelete",
        detail: `\u300C${todo.title}\u300D${todo.project_name ? ` \xB7 ${todo.project_name}` : ""}${todo.attachments?.length ? ` \xB7 ${todo.attachments.length} \u4E2A\u9644\u4EF6` : ""}`,
        resourceName: todo.title,
        onConfirm: (payload) => onConfirmDelete?.(payload),
        onCancel: () => onAskDelete?.(),
        busy: saving
      }) : null,
      transferOpen ? h(
        "div",
        {
          style: {
            marginTop: 4,
            padding: 8,
            borderRadius: 8,
            border: `1px solid ${C.line}`,
            background: C.layer2,
            display: "flex",
            gap: 6,
            flexWrap: "wrap",
            alignItems: "center"
          }
        },
        h(
          "select",
          {
            className: "sd-input",
            "aria-label": t2("todoTransferTarget"),
            value: transferTo,
            onChange: (event) => setTransferTo(event.target.value),
            style: { ...S.input, width: "auto", minWidth: 140 }
          },
          transferCandidates.map((m) => h("option", { key: m.username, value: m.username }, m.label))
        ),
        h("input", {
          type: "text",
          className: "sd-input",
          placeholder: t2("todoTransferNote"),
          value: transferNote,
          onChange: (event) => setTransferNote(event.target.value),
          style: { ...S.input, flex: "1 1 180px", fontSize: 12 }
        }),
        h(
          "button",
          {
            type: "button",
            className: "sd-btn sd-btn-primary",
            style: S.primary,
            disabled: saving || !transferTo,
            onClick: () => void submitTransfer()
          },
          t2("todoTransferSend")
        ),
        h(
          "button",
          {
            type: "button",
            className: "sd-btn",
            style: S.btn,
            onClick: () => setTransferOpen(false)
          },
          t2("cancel")
        )
      ) : null,
      replyOpen ? h(
        "div",
        {
          style: {
            marginTop: 4,
            padding: 8,
            borderRadius: 8,
            border: `1px solid ${C.line}`,
            background: C.layer2,
            display: "flex",
            flexDirection: "column",
            gap: 8
          }
        },
        h("textarea", {
          rows: 4,
          className: "sd-input",
          placeholder: t2("todoReplyPlaceholder"),
          value: replyDraft,
          onChange: (event) => setReplyDraft(event.target.value),
          style: { ...S.input, resize: "vertical", lineHeight: 1.5 }
        }),
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
          h(
            "label",
            {
              className: "sd-btn",
              style: { ...S.btn, cursor: saving ? "not-allowed" : "pointer", display: "inline-flex", alignItems: "center", gap: 4 }
            },
            saving ? t2("todoUploading") : `\u{1F4CE} ${t2("todoUploadAttachment")}`,
            h("input", {
              type: "file",
              multiple: true,
              disabled: saving,
              style: { display: "none" },
              onChange: async (event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                for (const file of files) {
                  await actions2.uploadTodoAttachment(todo.id, file);
                }
              }
            })
          ),
          h("span", { style: { fontSize: 11.5, color: C.tertiary } }, `${t2("todoAttachments")} (${attachments.length}/10 \xB7 \u226420MB)`)
        ),
        h(AttachmentList, { attachments, canDeleteAtt, saving, t: t2, actions: actions2 }),
        !done && !canCompleteNow ? h("div", { style: { fontSize: 11.5, color: C.warn } }, t2("todoReplyRequireHint")) : null,
        h(
          "div",
          { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
          !done ? h(
            "button",
            {
              type: "button",
              className: "sd-btn sd-btn-primary",
              style: S.primary,
              disabled: saving || !canCompleteNow,
              onClick: () => void submitReply("complete")
            },
            t2("todoReplyComplete")
          ) : null,
          h(
            "button",
            {
              type: "button",
              className: done ? "sd-btn sd-btn-primary" : "sd-btn",
              style: done ? S.primary : S.btn,
              disabled: saving,
              onClick: () => void submitReply("continue")
            },
            done ? t2("todoSave") : t2("todoReplyContinue")
          ),
          h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              onClick: () => setReplyOpen(false)
            },
            t2("cancel")
          )
        )
      ) : null,
      aiToast ? h("div", { style: { fontSize: 11.5, color: C.okc, marginTop: 2 } }, aiToast) : null,
      h(CommentsThread, {
        targetType: "todo",
        targetId: todo.id,
        comments: todo.comments ?? [],
        t: t2,
        actions: actions2
      }),
      expanded || hasOwnReply ? h(
        "div",
        {
          style: {
            marginTop: 4,
            paddingTop: 8,
            borderTop: `1px solid ${C.line}`,
            display: "flex",
            flexDirection: "column",
            gap: 6
          }
        },
        expanded && todo.description ? h("div", { style: { fontSize: 12.5, color: C.text, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, todo.description) : null,
        hasOwnReply ? h(
          "div",
          {
            style: {
              padding: "6px 8px",
              borderRadius: 6,
              border: `1px solid ${C.line}`,
              background: C.layer2,
              display: "flex",
              flexDirection: "column",
              gap: 4
            }
          },
          h(
            "div",
            { style: { fontSize: 11.5, fontWeight: 600, color: C.dim } },
            [
              t2("todoReplyLabel"),
              todo.replied_by ? todo.replied_by : null,
              todo.replied_at ? formatStamp(todo.replied_at) : null
            ].filter(Boolean).join(" \xB7 ")
          ),
          todo.reply_summary ? h("div", { style: { fontSize: 12, color: C.text, fontWeight: 500 } }, `${t2("todoSummaryLabel")}\uFF1A${todo.reply_summary}`) : null,
          todo.reply_text ? h("div", { style: { fontSize: 12, color: C.text, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, todo.reply_text) : null,
          !replyOpen && attachments.length > 0 ? h(AttachmentList, { attachments, canDeleteAtt, saving, t: t2, actions: actions2 }) : null
        ) : null,
        expanded ? h(
          "div",
          { style: { fontSize: 11, color: C.tertiary } },
          [
            todo.created_at ? `${formatStamp(todo.created_at)}` : null,
            todo.completed_at ? `${t2("todoStatusDone")}: ${formatStamp(todo.completed_at)}` : null
          ].filter(Boolean).join(" \xB7 ")
        ) : null
      ) : null
    );
  }
  function TodosBody({ ctx }) {
    const { t: t2, viewer, actions: actions2 } = ctx;
    const todos = useSlice("todos");
    const [expandedId, setExpandedId] = useState(null);
    const [askDeleteId, setAskDeleteId] = useState(null);
    const canViewAll = true;
    const activeScope = todos.scope === "all" && !canViewAll ? "mine" : todos.scope;
    const projList = visibleProjects(todos, viewer);
    const me = todos.summary?.username || "";
    const myOpen = Number(todos.summary?.myOpenCount ?? 0);
    const incomingCount = Number(todos.summary?.incomingTransferCount ?? (todos.incomingTransfers ?? []).length);
    const myMineBadge = myOpen + incomingCount;
    const createdOpen = Number(todos.summary?.createdOpenCount ?? 0);
    const totalOpen = todos.summary?.totalOpenCount;
    const scopes = [
      { id: "mine", label: myMineBadge > 0 ? `${t2("todoScopeMine")} (${myMineBadge})` : t2("todoScopeMine") },
      { id: "created", label: createdOpen > 0 ? `${t2("todoScopeCreated")} (${createdOpen})` : t2("todoScopeCreated") },
      ...canViewAll ? [{ id: "all", label: totalOpen != null && totalOpen > 0 ? `${t2("todoScopeAll")} (${totalOpen})` : t2("todoScopeAll") }] : []
    ];
    const statuses = [
      { id: "open", label: t2("todoFilterOpen") },
      { id: "done", label: t2("todoFilterDone") },
      { id: "all", label: t2("todoFilterAll") }
    ];
    return h(
      "div",
      null,
      h("div", { style: { ...S.dim, fontSize: 12, marginBottom: 8 } }, t2("todoAiHint")),
      h(TodoNlBar, { t: t2, todos, actions: actions2 }),
      h(TodoDraftsPreview, { t: t2, todos, projects: projList, actions: actions2 }),
      todos.composerOpen ? h(TodoComposer, { t: t2, todos, projects: projList, actions: actions2 }) : null,
      activeScope === "mine" && todos.status !== "done" ? h(IncomingTransfersBanner, { transfers: todos.incomingTransfers, t: t2, saving: Boolean(todos.saving), actions: actions2 }) : null,
      h(
        "div",
        { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 10 } },
        h(
          "div",
          { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
          scopes.map(
            (item) => h(
              "button",
              {
                key: item.id,
                type: "button",
                className: "sd-btn",
                style: segStyle(activeScope === item.id),
                onClick: () => actions2.setTodoFilter({ scope: item.id })
              },
              item.label
            )
          )
        ),
        h(
          "div",
          { style: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" } },
          projList.length > 0 ? h(
            "select",
            {
              className: "sd-input",
              "aria-label": t2("todoProject"),
              value: todos.projectFilter ?? "",
              onChange: (event) => actions2.setTodoFilter({ projectFilter: event.target.value }),
              style: { ...S.btn, width: "auto", padding: "4px 8px", fontSize: 12 }
            },
            h("option", { value: "" }, t2("todoProjectAll")),
            h("option", { value: "none" }, t2("todoProjectNone")),
            projList.map((p) => h("option", { key: p.id, value: String(p.id) }, p.name))
          ) : null,
          statuses.map(
            (item) => h(
              "button",
              {
                key: item.id,
                type: "button",
                className: "sd-btn",
                style: segStyle(todos.status === item.id),
                onClick: () => actions2.setTodoFilter({ status: item.id })
              },
              item.label
            )
          )
        )
      ),
      todos.note ? h("div", { style: { marginBottom: 8, fontSize: 12, color: todos.note.tone === "ok" ? C.okc : C.bad } }, todos.note.text) : null,
      todos.error ? h("div", { style: { ...S.err, marginBottom: 8 } }, `${t2("error")}: ${todos.error}`) : null,
      todos.busy && todos.rows.length === 0 ? h("div", { style: S.dim }, t2("loading")) : todos.rows.length === 0 ? h("div", { style: { ...S.dim, padding: "18px 4px" } }, t2("todoEmpty")) : h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 8 } },
        todos.rows.map(
          (todo) => h(TodoRow, {
            key: todo.id,
            todo,
            me,
            t: t2,
            members: memberOptions(todos, todo.project_id != null ? String(todo.project_id) : ""),
            saving: Boolean(todos.saving),
            expanded: expandedId === todo.id,
            onToggleExpand: () => setExpandedId(expandedId === todo.id ? null : todo.id),
            askDelete: askDeleteId === todo.id,
            onAskDelete: () => setAskDeleteId(askDeleteId === todo.id ? null : todo.id),
            onConfirmDelete: (payload) => {
              setAskDeleteId(null);
              void actions2.deleteTodo(todo.id, payload);
            },
            actions: actions2,
            uiWorkspace: ctx.uiWorkspace,
            closePanel: ctx.closePanel
          })
        )
      )
    );
  }
  var TODOS = {
    id: "todos",
    needs: null,
    // 0.50.0: 待办 is a global function every signed-in account has
    label: (t2) => t2("tabTodos"),
    enter: (ctx) => {
      const canViewAll = true;
      const currentScope = ctx.store.get("todos").scope;
      void ctx.actions.loadMembers();
      void ctx.actions.loadProjects();
      void ctx.actions.loadTodos(currentScope === "all" && !canViewAll ? { scope: "mine" } : {});
    },
    render: (ctx) => h(TodosBody, { ctx })
  };

  // src/client/tabs/users.js
  var noteLine2 = (note, style) => note ? h("div", { style: { ...style ?? {}, fontSize: 12, color: note.tone === "ok" ? C.okc : C.bad } }, note.text) : null;
  var menuLabel = (t2, menu) => {
    const key = menuLabelKey(menu);
    return key ? t2(key) : menu;
  };
  function filterUsersList(rows, { filter, search }) {
    const q = String(search || "").trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (row.status === "pending") return false;
      if (filter?.kind === "active" && row.status !== "active") return false;
      if (filter?.kind === "disabled" && row.status !== "disabled") return false;
      if (filter?.kind === "project" && !(row.projects ?? []).map(Number).includes(Number(filter.id))) return false;
      if (filter?.kind === "menu") {
        if (row.role === "admin" || !(row.menus ?? []).includes(filter.id)) return false;
      }
      if (q) {
        const hay = `${row.username ?? ""} ${row.note ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }
  var chipEl = (key, label, tone, aria, onRemove) => h(
    "span",
    { key, style: { ...S.pill(tone), display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11 } },
    h("span", null, label),
    h(
      "button",
      {
        type: "button",
        "aria-label": aria,
        onClick: onRemove,
        style: { border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: 0, fontSize: 11, lineHeight: 1 }
      },
      "\xD7"
    )
  );
  function PermissionPicker({ title, options, selected, onToggle, onSave, onCancel, t: t2 }) {
    return h(
      "div",
      {
        style: {
          marginTop: 6,
          padding: "8px 10px",
          borderRadius: 8,
          border: `1px solid ${C.brand}`,
          background: C.layer2,
          display: "flex",
          flexDirection: "column",
          gap: 6,
          minWidth: 176
        }
      },
      h("div", { style: { fontSize: 11.5, fontWeight: 600 } }, title),
      h("div", { style: { ...S.dim, fontSize: 11 } }, t2("usersPickerHint")),
      options.length === 0 ? h("div", { style: { ...S.dim, fontSize: 11.5 } }, t2("usersNoMatches")) : h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 3, maxHeight: 168, overflowY: "auto" } },
        options.map(
          (opt) => h(
            "label",
            { key: opt.id, style: { display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" } },
            h("input", { type: "checkbox", checked: selected.includes(String(opt.id)), onChange: () => onToggle(opt.id) }),
            h("span", null, opt.label),
            opt.sub ? h("span", { style: { ...S.dim, fontSize: 11 } }, opt.sub) : null
          )
        )
      ),
      h(
        "div",
        { style: { display: "flex", gap: 6, marginTop: 2 } },
        h(
          "button",
          { type: "button", className: "sd-btn sd-btn-primary", style: { ...S.primary, padding: "2px 10px", fontSize: 11.5 }, onClick: onSave },
          t2("accountNoteSave")
        ),
        h(
          "button",
          { type: "button", className: "sd-btn", style: { ...S.btn, padding: "2px 10px", fontSize: 11.5 }, onClick: onCancel },
          t2("cancel")
        )
      )
    );
  }
  function PendingBanner({ t: t2, pending, actions: actions2 }) {
    if (!pending.length) return null;
    return h(
      "div",
      {
        style: {
          marginBottom: 10,
          padding: "10px 12px",
          borderRadius: 10,
          border: `1px solid ${C.warn}`,
          background: C.layer2,
          display: "flex",
          flexDirection: "column",
          gap: 8
        }
      },
      h("div", { style: { fontSize: 12.5, fontWeight: 600, color: C.warn } }, `${t2("pendingList")} (${pending.length})`),
      h(
        "div",
        { style: { display: "flex", flexWrap: "wrap", gap: 8 } },
        pending.map(
          (row) => h(
            "div",
            {
              key: row.username,
              style: { display: "inline-flex", alignItems: "center", gap: 8, padding: "5px 10px", borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg }
            },
            h("span", { style: { ...S.mono, fontWeight: 600 } }, row.username),
            h(
              "button",
              {
                type: "button",
                className: "sd-btn sd-btn-primary",
                style: { ...S.primary, padding: "2px 8px", fontSize: 11.5 },
                onClick: () => void actions2.accountAct("accounts", { action: "approve", username: row.username })
              },
              t2("approve")
            ),
            h(
              "button",
              {
                type: "button",
                className: "sd-btn",
                style: { ...S.btn, padding: "2px 8px", fontSize: 11.5 },
                onClick: () => void actions2.accountAct("accounts", { action: "reject", username: row.username })
              },
              t2("reject")
            )
          )
        )
      )
    );
  }
  function UserRow({ row, t: t2, activeProjects, menuCatalog, actions: actions2 }) {
    const [editingNote, setEditingNote] = useState(false);
    const [noteVal, setNoteVal] = useState(row.note ?? "");
    const [pickerKind, setPickerKind] = useState("");
    const [draft, setDraft] = useState([]);
    const [moreOpen, setMoreOpen] = useState(false);
    const [pwOpen, setPwOpen] = useState(false);
    const [pwVal, setPwVal] = useState("");
    const [confirmDel, setConfirmDel] = useState(false);
    const [delName, setDelName] = useState("");
    const isAdmin = row.role === "admin";
    const userProjIds = (row.projects ?? []).map(Number);
    const myProjects = activeProjects.filter((p) => userProjIds.includes(Number(p.id)));
    const myMenus = Array.isArray(row.menus) ? row.menus.filter((menu) => menu !== "*") : [];
    const totalTok = (row.usage?.prompt ?? 0) + (row.usage?.completion ?? 0);
    const initial = String(row.username || "?").slice(0, 1).toUpperCase();
    const commitNote = async () => {
      setEditingNote(false);
      if (String(noteVal ?? "").trim() !== String(row.note ?? "").trim()) {
        await actions2.accountAct("accounts", { action: "set-note", username: row.username, note: noteVal });
      }
    };
    const openPicker = (kind) => {
      const currentIds = kind === "project" ? userProjIds : kind === "menus" ? myMenus : [];
      setDraft(currentIds.map(String));
      setPickerKind(kind);
      setMoreOpen(false);
    };
    const toggleDraft = (id) => {
      const next = String(id);
      setDraft((prev) => prev.includes(next) ? prev.filter((entry) => entry !== next) : [...prev, next]);
    };
    const savePicker = async () => {
      const kind = pickerKind;
      setPickerKind("");
      if (kind === "project") await actions2.setMemberProjects(row.username, draft.map(Number));
      else if (kind === "menus") await actions2.setMemberMenus(row.username, draft);
    };
    const addButton = (kind, label) => h(
      "button",
      {
        type: "button",
        className: "sd-btn",
        "aria-label": `pick-${kind}-${row.username}`,
        onClick: () => pickerKind === kind ? setPickerKind("") : openPicker(kind),
        style: { ...S.btn, padding: "1px 6px", fontSize: 11, borderRadius: 999 }
      },
      label
    );
    return h(
      "tr",
      { style: { background: row.status === "disabled" ? C.layer2 : void 0 } },
      // Who
      h(
        "td",
        { style: { ...S.td, minWidth: 150 } },
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 8 } },
          h(
            "span",
            {
              style: {
                width: 24,
                height: 24,
                borderRadius: "50%",
                background: isAdmin ? C.brand : C.layer2,
                color: isAdmin ? "#fff" : C.text,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 11.5,
                fontWeight: 600,
                flexShrink: 0
              }
            },
            initial
          ),
          h("span", { style: { ...S.mono, fontWeight: 600, fontSize: 13 } }, row.username),
          row.status !== "active" ? h("span", { style: S.pill(C.dim) }, row.status) : null
        ),
        h(
          "div",
          { style: { marginTop: 3, fontSize: 11.5 } },
          editingNote ? h("input", {
            type: "text",
            className: "sd-input",
            value: noteVal,
            placeholder: t2("accountNotePlaceholder"),
            autoFocus: true,
            onChange: (e) => setNoteVal(e.target.value),
            onBlur: () => void commitNote(),
            onKeyDown: (e) => {
              if (e.key === "Enter") void commitNote();
              if (e.key === "Escape") {
                setNoteVal(row.note ?? "");
                setEditingNote(false);
              }
            },
            style: { ...S.input, padding: "2px 6px", fontSize: 11.5, width: "100%" }
          }) : h(
            "button",
            {
              type: "button",
              title: t2("accountNote"),
              onClick: () => {
                setNoteVal(row.note ?? "");
                setEditingNote(true);
              },
              style: {
                border: "none",
                background: "transparent",
                padding: 0,
                color: row.note ? C.text : C.dim,
                fontSize: 11.5,
                cursor: "pointer",
                textAlign: "left"
              }
            },
            row.note || `+ ${t2("accountNote")}`
          )
        )
      ),
      // Role
      h("td", { style: S.td }, h("span", { style: S.pill(isAdmin ? C.brand : C.dim) }, row.role)),
      // Project access: chips + checkbox picker
      h(
        "td",
        { style: { ...S.td, minWidth: 170 } },
        isAdmin ? h("span", { style: { ...S.dim, fontSize: 11.5 } }, t2("usersAdminAll")) : h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 4 } },
          h(
            "div",
            { style: { display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" } },
            myProjects.length === 0 ? h("span", { style: { ...S.dim, fontSize: 11.5 } }, "\u2014") : null,
            myProjects.map(
              (project) => chipEl(`p-${project.id}`, project.name, C.brand, `remove-${project.name}`, () => void actions2.toggleMemberProject(row.username, project.id))
            ),
            addButton("project", t2("usersAddChip"))
          ),
          pickerKind === "project" ? h(PermissionPicker, {
            title: t2("usersPickerProjects"),
            options: activeProjects.map((project) => ({ id: project.id, label: project.name, sub: project.org_name || "" })),
            selected: draft,
            onToggle: toggleDraft,
            onSave: () => void savePicker(),
            onCancel: () => setPickerKind(""),
            t: t2
          }) : null
        )
      ),
      // Menu permissions: one menu = one permission, granted on the account itself
      h(
        "td",
        { style: { ...S.td, minWidth: 200 } },
        isAdmin ? h("span", { style: { ...S.dim, fontSize: 11.5 } }, t2("usersAdminAll")) : h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 4 } },
          h(
            "div",
            { style: { display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" } },
            myMenus.length === 0 ? h("span", { style: { ...S.dim, fontSize: 11.5 } }, "\u2014") : null,
            myMenus.map(
              (menu) => chipEl(`m-${menu}`, menuLabel(t2, menu), C.dim, `remove-${menu}`, () => void actions2.toggleMemberMenu(row.username, menu))
            ),
            addButton("menus", t2("usersAddChip"))
          ),
          pickerKind === "menus" ? h(PermissionPicker, {
            title: t2("usersPickerMenus"),
            options: menuCatalog.map((menu) => ({ id: menu, label: menuLabel(t2, menu), sub: "" })),
            selected: draft,
            onToggle: toggleDraft,
            onSave: () => void savePicker(),
            onCancel: () => setPickerKind(""),
            t: t2
          }) : null
        )
      ),
      // Usage
      h("td", { style: S.td }, h("span", { className: "sd-num", style: { ...S.dim, fontSize: 11 } }, `${bigNumber(totalTok)} tok`)),
      // Low-frequency / destructive actions
      h(
        "td",
        { style: S.td },
        isAdmin ? h("span", { style: { ...S.dim, fontSize: 11 } }, "\u2014") : h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" } },
          h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: { ...S.btn, padding: "1px 8px", fontSize: 11 },
              onClick: () => {
                setMoreOpen(!moreOpen);
                setConfirmDel(false);
                setPwOpen(false);
              }
            },
            moreOpen ? t2("cancel") : `${t2("usersMoreActions")} \u25BE`
          ),
          moreOpen ? h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 5, alignItems: "flex-start" } },
            h(
              "button",
              {
                type: "button",
                className: "sd-btn",
                style: { ...S.btn, padding: "2px 8px", fontSize: 11 },
                onClick: () => void actions2.accountAct("accounts", { action: row.status === "active" ? "disable" : "enable", username: row.username })
              },
              row.status === "active" ? t2("disable") : t2("enable")
            ),
            h(
              "button",
              { type: "button", className: "sd-btn", style: { ...S.btn, padding: "2px 8px", fontSize: 11 }, onClick: () => setPwOpen(!pwOpen) },
              t2("resetPassword")
            ),
            h(
              "button",
              { type: "button", className: "sd-btn", style: { ...S.danger, padding: "2px 8px", fontSize: 11 }, onClick: () => setConfirmDel(!confirmDel) },
              confirmDel ? t2("usersDeleteConfirm") : t2("deleteAccount")
            )
          ) : null,
          confirmDel ? h(ConfirmGate, {
            t: t2,
            kind: "accountDelete",
            detail: `\u5220\u9664\u300C${row.username}\u300D\u4F1A\u540C\u65F6\u540A\u9500\u5B83\u7684\u767B\u5F55\u4F1A\u8BDD\u4E0E MCP Token\uFF0C\u5386\u53F2\u7528\u91CF\u4FDD\u7559\u3002`,
            resourceName: row.username,
            value: delName,
            onChange: setDelName,
            onConfirm: (payload) => {
              setConfirmDel(false);
              setDelName("");
              void actions2.accountAct("accounts", { action: "delete", username: row.username, ...payload });
            },
            onCancel: () => {
              setConfirmDel(false);
              setDelName("");
            }
          }) : null,
          pwOpen ? h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 4 } },
            h("input", {
              type: "text",
              className: "sd-input",
              value: pwVal,
              placeholder: t2("resetPasswordPlaceholder"),
              onChange: (e) => setPwVal(e.target.value),
              style: { ...S.input, padding: "2px 6px", fontSize: 11, width: 140 }
            }),
            h(
              "button",
              {
                type: "button",
                className: "sd-btn sd-btn-primary",
                style: { ...S.primary, padding: "2px 8px", fontSize: 11 },
                disabled: pwVal.length < 8,
                onClick: async () => {
                  const nextPw = pwVal;
                  setPwVal("");
                  setPwOpen(false);
                  await actions2.accountAct("accounts", { action: "reset-password", username: row.username, password: nextPw });
                }
              },
              t2("resetPasswordSave")
            )
          ) : null
        )
      )
    );
  }
  function PeopleWorkbench({ t: t2, accounts, projects, menus, actions: actions2 }) {
    const [search, setSearch] = useState("");
    const [showDisabled, setShowDisabled] = useState(true);
    const rows = accounts.rows ?? [];
    const pending = rows.filter((r) => r.status === "pending");
    const activeProjects = (projects.rows ?? []).filter((p) => p.status !== "archived");
    const menuCatalog = (menus.catalog ?? []).length > 0 ? menus.catalog : MENU_IDS;
    const disabledCount = rows.filter((r) => r.status === "disabled").length;
    const visibleMembers = filterUsersList(rows, { filter: showDisabled ? { kind: "all" } : { kind: "active" }, search });
    const headers = [t2("usersColUser"), t2("usersColRole"), t2("usersColProjects"), t2("usersColMenus"), t2("usersColUsage"), t2("usersColActions")];
    return h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: 10 } },
      h(PendingBanner, { t: t2, pending, actions: actions2 }),
      h(
        "div",
        { style: { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" } },
        h("input", {
          type: "text",
          className: "sd-input",
          value: search,
          placeholder: t2("usersSearchPlaceholder"),
          onChange: (e) => setSearch(e.target.value),
          style: { ...S.input, flex: 1, minWidth: 180, padding: "5px 10px", fontSize: 12.5 }
        }),
        h(
          "label",
          { style: { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: C.dim, cursor: "pointer" } },
          h("input", { type: "checkbox", checked: showDisabled, onChange: () => setShowDisabled(!showDisabled) }),
          `${t2("usersShowDisabled")} (${disabledCount})`
        )
      ),
      noteLine2(accounts.note),
      // REQ-032: 待办 is a system function, so it is deliberately absent from the
      // menu column. Say so out loud instead of leaving an empty-looking table cell.
      h("div", { style: { ...S.dim, fontSize: 11.5 } }, t2("usersSystemFunctions")),
      visibleMembers.length === 0 ? h("div", { style: { ...S.dim, padding: "20px 0" } }, t2("usersNoMatches")) : h(
        "div",
        { style: { overflowX: "auto" } },
        h(
          "table",
          { style: { ...S.table, minWidth: 640 } },
          h("thead", null, h("tr", null, headers.map((label) => h("th", { key: label, style: S.th }, label)))),
          h(
            "tbody",
            null,
            visibleMembers.map((row) => h(UserRow, { key: row.username, row, t: t2, activeProjects, menuCatalog, actions: actions2 }))
          )
        )
      )
    );
  }
  function SystemOpsSection({ t: t2, accounts, feedback, notify: notify2, actions: actions2 }) {
    return h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: 14 } },
      h(FeishuWebhookCard, {
        title: t2("feishuNotifyTitle"),
        hint: t2("feishuNotifyHint"),
        entry: notify2?.data?.global,
        notifyState: notify2,
        t: t2,
        actions: actions2
      }),
      sectionEl(
        t2("signedInDevices"),
        (accounts.sessions ?? []).length === 0 ? h("div", { style: S.dim }, t2("noSessions")) : h(
          "table",
          { style: S.table },
          h("thead", null, h("tr", null, [t2("account"), t2("deviceName"), t2("expires"), t2("lastSeen"), ""].map((label) => h("th", { key: label, style: S.th }, label)))),
          h(
            "tbody",
            null,
            accounts.sessions.map(
              (row, index) => h(
                "tr",
                { key: `${row.account ?? "x"}-${index}` },
                h("td", { style: S.td }, h("span", { style: S.mono }, row.account ?? "\u2014")),
                h("td", { style: S.td }, h("span", { style: { ...S.dim, fontSize: 11 } }, row.deviceId ?? "\u2014")),
                h("td", { style: S.td }, h("span", { style: S.mono }, row.expiresAt ? new Date(row.expiresAt * 1e3).toLocaleDateString() : "\u2014")),
                h("td", { style: S.td }, h("span", { style: S.dim }, row.lastSeen ? new Date(row.lastSeen * 1e3).toLocaleString() : "\u2014")),
                h(
                  "td",
                  { style: S.td },
                  h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => void actions2.accountAct("sessions", { action: "revoke", username: row.account }) }, t2("kickOff"))
                )
              )
            )
          )
        )
      ),
      sectionEl(
        t2("createAdmin"),
        h("div", { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, t2("createAdminHint")),
        h(
          "div",
          { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" } },
          h(Field, { label: t2("username"), value: accounts.form.username, onChange: (value) => actions2.setAdminForm({ username: value }) }),
          h(PasswordField, { label: t2("password"), value: accounts.form.password, onChange: (value) => actions2.setAdminForm({ password: value }), t: t2, styles: S }),
          h(
            "button",
            {
              type: "button",
              className: "sd-btn sd-btn-primary",
              style: S.primary,
              onClick: async () => {
                await actions2.accountAct("accounts", { action: "create-admin", username: accounts.form.username, password: accounts.form.password });
                actions2.setAdminForm({ username: "", password: "" });
              }
            },
            t2("createAdmin")
          )
        ),
        noteLine2(accounts.note, { marginTop: 6 })
      ),
      sectionEl(
        t2("feedbackList"),
        (feedback.list ?? []).length === 0 ? h("div", { style: S.dim }, t2("noFeedback")) : h(
          "div",
          null,
          feedback.list.map(
            (row) => h(
              "div",
              { key: row.id, style: { marginBottom: 8, padding: "6px 8px", borderRadius: 6, background: C.layer2, fontSize: 11 } },
              h("div", { style: S.mono }, `${row.at} \xB7 ${row.account ?? "\u672A\u767B\u5F55"} \xB7 ${row.id}`),
              h("div", { style: S.dim }, `${(row.payload?.summary ?? "").slice(0, 80)}${row.payload?.error ? ` \u2014 ${String(row.payload.error).slice(0, 120)}` : ""}`)
            )
          )
        )
      )
    );
  }
  function UsersBody({ ctx, initialSection = "people" }) {
    const { t: t2, actions: actions2, viewer } = ctx;
    const accounts = useSlice("accounts");
    const feedback = useSlice("feedback");
    const menus = useSlice("menus");
    const projects = useSlice("projects");
    const notify2 = useSlice("notify");
    const [section, setSection] = useState(initialSection);
    if (!viewer?.admin || viewer?.member) return null;
    const pendingCount = (accounts.rows ?? []).filter((r) => r.status === "pending").length;
    const nav = [
      { id: "people", label: t2("usersSecPeople"), badge: pendingCount },
      { id: "system", label: t2("usersSecSystem"), badge: 0 }
    ];
    return h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: 12 } },
      h(
        "div",
        { style: { display: "flex", gap: 6, flexWrap: "wrap", borderBottom: `1px solid ${C.line}`, paddingBottom: 8 } },
        nav.map(
          (item) => h(
            "button",
            {
              key: item.id,
              type: "button",
              className: "sd-btn",
              onClick: () => setSection(item.id),
              style: {
                ...section === item.id ? S.primary : S.btn,
                display: "inline-flex",
                alignItems: "center",
                gap: 6
              }
            },
            item.label,
            item.badge > 0 ? h("span", { className: "sd-num", style: S.pill(C.warn) }, String(item.badge)) : null
          )
        )
      ),
      section === "people" ? h(PeopleWorkbench, { t: t2, accounts, projects, menus, actions: actions2 }) : h(SystemOpsSection, { t: t2, accounts, feedback, notify: notify2, actions: actions2 })
    );
  }
  var USERS = {
    id: "users",
    needs: "tab.users",
    label: (t2) => t2("tabUsers"),
    enter: (ctx) => {
      if (!ctx.viewer?.admin || ctx.viewer?.member) return;
      void ctx.actions.loadUsersOverview();
      void ctx.actions.loadMenusCatalog();
      void ctx.actions.loadNotifyConfig();
    },
    render: (ctx) => h(UsersBody, { ctx })
  };

  // src/client/tabs/projects.js
  var formatSize2 = (bytes) => {
    const n = Number(bytes ?? 0);
    if (n < 1024) return `${n}B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
    return `${(n / (1024 * 1024)).toFixed(1)}MB`;
  };
  var itemStatusTone = (st) => st === "done" ? C.okc : st === "accepted" ? C.brand : st === "rejected" ? C.bad : C.warn;
  var itemStatusLabel = (st, t2) => st === "done" ? t2("projectItemStatusDone") : st === "accepted" ? t2("projectItemStatusAccepted") : st === "rejected" ? t2("projectItemStatusRejected") : t2("projectItemStatusPending");
  function visibleProjectsForViewer(projectsState, todosState, viewer) {
    const list = (projectsState.visible ?? []).length > 0 ? projectsState.visible : todosState.projects ?? [];
    if (!viewer?.member) return list;
    const me = todosState.summary?.username;
    if (!me) return list;
    return list.filter((p) => (p.members ?? []).some((m) => m.username === me));
  }
  function ProjectComposer({ project, kind, t: t2, submitting, onClose, actions: actions2 }) {
    const [title, setTitle] = useState("");
    const [content, setContent] = useState("");
    const [files, setFiles] = useState([]);
    const canSubmit = Boolean(String(title).trim() || String(content).trim()) && !submitting;
    return h(
      Card,
      {
        title: `${project.name} \xB7 ${kind === "bug" ? t2("projectSubmitBug") : t2("projectSubmitReq")}`,
        style: { marginBottom: 14, borderColor: kind === "bug" ? C.bad : C.brand },
        children: [
          h("input", {
            type: "text",
            className: "sd-input",
            placeholder: t2("projectItemTitle"),
            value: title,
            onChange: (event) => setTitle(event.target.value),
            style: { ...S.input, marginBottom: 6, fontWeight: 600 }
          }),
          h("textarea", {
            rows: 4,
            className: "sd-input",
            placeholder: t2("projectItemContent"),
            value: content,
            onChange: (event) => setContent(event.target.value),
            style: { ...S.input, resize: "vertical", lineHeight: 1.5, marginBottom: 6 }
          }),
          h(
            "div",
            { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
            h(
              "label",
              { className: "sd-btn", style: { ...S.btn, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 } },
              `\u{1F4CE} ${t2("todoUploadAttachment")}`,
              h("input", {
                type: "file",
                multiple: true,
                style: { display: "none" },
                onChange: (event) => {
                  const picked = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  if (picked.length > 0) setFiles((prev) => [...prev, ...picked].slice(0, 10));
                }
              })
            ),
            files.length > 0 ? h("span", { style: { fontSize: 11.5, color: C.dim } }, files.map((f) => `${f.name} (${formatSize2(f.size)})`).join("\u3001")) : h("span", { style: { fontSize: 11.5, color: C.tertiary } }, `${t2("todoAttachments")} (0/10 \xB7 \u226420MB)`)
          )
        ],
        footer: [
          h(
            "button",
            {
              key: "go",
              type: "button",
              className: "sd-btn sd-btn-primary",
              style: S.primary,
              disabled: !canSubmit,
              onClick: async () => {
                const ok = await actions2.submitProjectItem({ project_id: project.id, kind, title, content, files });
                if (ok) onClose();
              }
            },
            submitting ? t2("todoUploading") : t2("projectItemSubmit")
          ),
          h(
            "button",
            {
              key: "cancel",
              type: "button",
              className: "sd-btn",
              style: S.btn,
              onClick: onClose
            },
            t2("cancel")
          )
        ]
      }
    );
  }
  function ProjectInboxDetail({ project, projectsState, t: t2, actions: actions2, uiWorkspace, closePanel }) {
    const [noteFor, setNoteFor] = useState({});
    const [aiToastFor, setAiToastFor] = useState({});
    const items = projectsState.inboxItems ?? [];
    const linkedTodos = projectsState.linkedTodos ?? [];
    return h(
      Card,
      {
        title: `${project.name} \xB7 ${t2("projectInboxTitle")}`,
        style: { marginTop: 14 },
        children: projectsState.inboxBusy ? h("div", { style: S.dim }, t2("loading")) : items.length === 0 && linkedTodos.length === 0 ? h("div", { style: S.dim }, t2("projectInboxEmpty")) : [
          ...items.map(
            (item) => h(
              "div",
              {
                key: `item-${item.id}`,
                style: {
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: `1px solid ${C.line}`,
                  background: C.layer2,
                  display: "flex",
                  flexDirection: "column",
                  gap: 5
                }
              },
              h(
                "div",
                { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" } },
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
                  h("span", { style: S.pill(item.kind === "bug" ? C.bad : C.brand) }, item.kind === "bug" ? t2("projectItemKindBug") : t2("projectItemKindReq")),
                  h("span", { style: { fontSize: 13, fontWeight: 600, color: C.text } }, item.title),
                  h("span", { style: S.pill(itemStatusTone(item.status)) }, itemStatusLabel(item.status, t2)),
                  item.synced_ref ? h("span", { style: S.pill(C.dim) }, `${t2("todoSyncedBadge")} ${item.synced_ref}`) : null
                ),
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", gap: 6 } },
                  h("span", { style: { fontSize: 11.5, color: C.tertiary } }, `${t2("todoCreator")}: ${item.creator}`),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "sd-btn",
                      style: { ...S.btn, padding: "2px 8px", fontSize: 11 },
                      onClick: async () => {
                        const res = await handOffToAi({ prompt: buildProjectItemAiPrompt(item, project), uiWorkspace, closePanel });
                        if (res?.mode === "clipboard") setAiToastFor({ ...aiToastFor, [item.id]: t2("sendToAiCopied") });
                      }
                    },
                    t2("sendToAi")
                  )
                )
              ),
              item.content ? h("div", { style: { fontSize: 12, color: C.text, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, item.content) : null,
              (item.attachments ?? []).length > 0 ? h(
                "div",
                { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
                item.attachments.map(
                  (att) => h(
                    "a",
                    {
                      key: att.id,
                      href: `/spark-dash/api/projects/attachments/download?id=${encodeURIComponent(att.id)}`,
                      download: att.filename,
                      style: { fontSize: 11.5, color: C.brand, textDecoration: "none" }
                    },
                    `\u{1F4CE} ${att.filename} (${formatSize2(att.size)})`
                  )
                )
              ) : null,
              item.resolution_note ? h("div", { style: { fontSize: 12, color: C.okc } }, `${t2("projectItemResolution")}\uFF1A${item.resolution_note}`) : null,
              aiToastFor[item.id] ? h("div", { style: { fontSize: 11.5, color: C.okc } }, aiToastFor[item.id]) : null,
              h(CommentsThread, {
                targetType: "project_item",
                targetId: item.id,
                comments: item.comments ?? [],
                t: t2,
                actions: actions2
              }),
              item.canManage ? h(
                "div",
                { style: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 2 } },
                h("input", {
                  type: "text",
                  className: "sd-input",
                  placeholder: t2("projectItemResolution"),
                  value: noteFor[item.id] ?? item.resolution_note ?? "",
                  onChange: (event) => setNoteFor({ ...noteFor, [item.id]: event.target.value }),
                  style: { ...S.input, flex: "1 1 180px", fontSize: 11.5 }
                }),
                ...["accepted", "done", "rejected"].map(
                  (nextSt) => h(
                    "button",
                    {
                      key: nextSt,
                      type: "button",
                      className: "sd-btn",
                      style: { ...S.btn, padding: "3px 8px", fontSize: 11.5 },
                      onClick: () => void actions2.updateProjectItem(item.id, { status: nextSt, resolution_note: noteFor[item.id] ?? item.resolution_note ?? "" })
                    },
                    itemStatusLabel(nextSt, t2)
                  )
                )
              ) : null
            )
          ),
          ...linkedTodos.map(
            (td) => h(
              "div",
              {
                key: `todo-${td.id}`,
                style: {
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: `1px solid ${C.line}`,
                  background: C.layer2,
                  display: "flex",
                  flexDirection: "column",
                  gap: 5
                }
              },
              h(
                "div",
                { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" } },
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
                  h("span", { style: S.pill(C.dim) }, `${t2("tabTodos")} #${td.id}`),
                  h("span", { style: { fontSize: 13, fontWeight: 600, color: C.text } }, td.title),
                  h("span", { style: S.pill(td.ready ? C.okc : C.warn) }, td.ready ? t2("projectTodoStageReady") : t2("projectTodoStageWaiting")),
                  td.synced_ref ? h("span", { style: S.pill(C.dim) }, `${t2("todoSyncedBadge")} ${td.synced_ref}`) : null
                ),
                h("span", { style: { fontSize: 11.5, color: C.tertiary } }, `${td.assignee} \xB7 ${td.creator}`)
              ),
              td.reply_text ? h("div", { style: { fontSize: 12, color: C.text, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, `${t2("todoReplyLabel")}\uFF1A${td.reply_text}`) : null,
              (td.attachments ?? []).length > 0 ? h(
                "div",
                { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
                td.attachments.map(
                  (att) => h(
                    "a",
                    {
                      key: att.id,
                      href: `/spark-dash/api/todos/attachments/download?id=${encodeURIComponent(att.id)}`,
                      download: att.filename,
                      style: { fontSize: 11.5, color: C.brand, textDecoration: "none" }
                    },
                    `\u{1F4CE} ${att.filename} (${formatSize2(att.size)})`
                  )
                )
              ) : null
            )
          )
        ]
      }
    );
  }
  function AdminProjectsManage({ projectsState, t: t2, actions: actions2 }) {
    const [archiveAsk, setArchiveAsk] = useState(null);
    const orgs = projectsState.orgs ?? [];
    const rows = projectsState.rows ?? [];
    const orgForm = projectsState.orgForm ?? { id: "", name: "" };
    const form = projectsState.form ?? { id: "", org_id: "", name: "", aliases: "", description: "", url: "", status: "active" };
    return sectionEl(
      t2("orgsAndProjects"),
      h(
        Card,
        {
          children: [
            archiveAsk ? h(ConfirmGate, {
              t: t2,
              kind: "projectArchive",
              detail: `\u300C${archiveAsk.name}\u300D\u5F52\u6863\u540E\u9879\u76EE\u4F1A\u88AB\u79FB\u51FA\u6210\u5458\u9879\u76EE\u83DC\u5355\uFF0C\u5173\u8054\u5F85\u529E\u4E0E\u9700\u6C42\u4ECD\u5728\u3002`,
              resourceName: archiveAsk.name,
              onConfirm: (payload) => {
                const target = archiveAsk;
                setArchiveAsk(null);
                void actions2.toggleProjectStatus(target, payload);
              },
              onCancel: () => setArchiveAsk(null)
            }) : null,
            h(
              "div",
              { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 10 } },
              h(Field, { label: t2("orgName"), value: orgForm.name, onChange: (v) => actions2.setOrgForm({ name: v }) }),
              h(
                "button",
                {
                  type: "button",
                  className: "sd-btn",
                  style: S.btn,
                  disabled: !String(orgForm.name ?? "").trim(),
                  onClick: () => void actions2.saveOrg()
                },
                orgForm.id ? t2("save") : t2("addOrg")
              )
            ),
            h(
              "div",
              { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" } },
              h(
                "label",
                { style: { ...S.field, minWidth: 130, marginBottom: 8 } },
                h("span", { style: S.label }, t2("orgName")),
                h(
                  "select",
                  {
                    className: "sd-input",
                    style: S.input,
                    value: form.org_id || (orgs[0] ? String(orgs[0].id) : ""),
                    onChange: (event) => actions2.setProjectForm({ org_id: event.target.value })
                  },
                  orgs.map((o) => h("option", { key: o.id, value: String(o.id) }, o.name))
                )
              ),
              h(Field, { label: t2("projectName"), value: form.name, onChange: (v) => actions2.setProjectForm({ name: v }) }),
              h(Field, { label: t2("projectUrl"), value: form.url ?? "", onChange: (v) => actions2.setProjectForm({ url: v }) }),
              h(Field, { label: t2("projectAliases"), value: form.aliases ?? "", onChange: (v) => actions2.setProjectForm({ aliases: v }) }),
              h(
                "button",
                {
                  type: "button",
                  className: "sd-btn sd-btn-primary",
                  style: S.primary,
                  disabled: !String(form.name ?? "").trim(),
                  onClick: () => void actions2.saveProject()
                },
                form.id ? t2("save") : t2("addProject")
              ),
              form.id ? h(
                "button",
                {
                  type: "button",
                  className: "sd-btn",
                  style: S.btn,
                  onClick: () => actions2.setProjectForm({ id: "", name: "", aliases: "", description: "", url: "", status: "active" })
                },
                t2("cancel")
              ) : null
            ),
            rows.length > 0 ? h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 6, marginTop: 10 } },
              rows.map(
                (p) => h(
                  "div",
                  {
                    key: p.id,
                    style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", padding: "6px 8px", borderRadius: 6, background: C.layer2 }
                  },
                  h(
                    "div",
                    { style: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 12.5 } },
                    h("span", { style: { fontWeight: 600 } }, p.name),
                    h("span", { style: S.pill(C.dim) }, p.org_name),
                    p.url ? h("span", { style: S.mono }, p.url) : null,
                    p.status === "archived" ? h("span", { style: S.pill(C.warn) }, t2("archived")) : null
                  ),
                  h(
                    "div",
                    { style: { display: "flex", gap: 6 } },
                    h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => actions2.editProject(p) }, t2("todoEdit")),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "sd-btn",
                        style: p.status === "archived" ? S.btn : S.danger,
                        onClick: () => p.status === "archived" ? void actions2.toggleProjectStatus(p) : setArchiveAsk(archiveAsk?.id === p.id ? null : p)
                      },
                      p.status === "archived" ? t2("activate") : t2("archive")
                    )
                  )
                )
              )
            ) : null
          ]
        }
      )
    );
  }
  function ProjectsBody({ ctx, projectId = null }) {
    const { t: t2, viewer, actions: actions2 } = ctx;
    const projectsState = useSlice("projects");
    const todosState = useSlice("todos");
    const notifyState = useSlice("notify");
    const [composer, setComposer] = useState(null);
    const all = visibleProjectsForViewer(projectsState, todosState, viewer).filter((p) => p.status !== "archived");
    const list = projectId == null ? all : all.filter((p) => Number(p.id) === Number(projectId));
    const selected = projectId != null ? list[0] ?? null : list.find((p) => p.id === projectsState.selectedId) ?? null;
    const isAdmin = !viewer.member && Boolean(viewer.admin);
    useEffect(() => {
      if (projectId != null) void actions2.loadProjectInbox(Number(projectId));
    }, [projectId]);
    return h(
      "div",
      null,
      projectsState.note ? h("div", { style: { marginBottom: 8, fontSize: 12, color: projectsState.note.tone === "ok" ? C.okc : C.bad } }, projectsState.note.text) : null,
      composer ? h(ProjectComposer, {
        project: composer.project,
        kind: composer.kind,
        t: t2,
        submitting: Boolean(projectsState.submitting),
        onClose: () => setComposer(null),
        actions: actions2
      }) : null,
      sectionEl(
        t2("projectsTitle"),
        list.length === 0 ? h("div", { style: S.dim }, t2("projectsEmpty")) : h(
          CardGrid,
          null,
          list.map(
            (proj) => h(Card, {
              key: proj.id,
              title: proj.name,
              badge: h("span", { style: S.pill(C.dim) }, proj.org_name),
              description: proj.description || proj.url || "\u2014",
              children: h(
                "div",
                { style: { display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 } },
                h("span", { style: S.pill((proj.pendingRequirements ?? 0) > 0 ? C.brand : C.dim) }, `${t2("projectPendingReqs")} ${proj.pendingRequirements ?? 0}`),
                h("span", { style: S.pill((proj.pendingBugs ?? 0) > 0 ? C.bad : C.dim) }, `${t2("projectPendingBugs")} ${proj.pendingBugs ?? 0}`),
                h("span", { style: S.pill(C.dim) }, `${t2("projectLinkedTodos")} ${proj.linkedTodoCount ?? 0}`)
              ),
              footer: [
                proj.url ? h(
                  "a",
                  {
                    key: "open",
                    href: proj.url,
                    target: "_blank",
                    rel: "noopener noreferrer",
                    className: "sd-btn",
                    style: { ...S.btn, textDecoration: "none" }
                  },
                  t2("projectOpenSite")
                ) : null,
                h(
                  "button",
                  {
                    key: "req",
                    type: "button",
                    className: "sd-btn",
                    style: S.btn,
                    onClick: () => setComposer({ project: proj, kind: "requirement" })
                  },
                  t2("projectSubmitReq")
                ),
                h(
                  "button",
                  {
                    key: "bug",
                    type: "button",
                    className: "sd-btn",
                    style: S.btn,
                    onClick: () => setComposer({ project: proj, kind: "bug" })
                  },
                  t2("projectSubmitBug")
                ),
                h(
                  "button",
                  {
                    key: "inbox",
                    type: "button",
                    className: selected?.id === proj.id ? "sd-btn sd-btn-primary" : "sd-btn",
                    style: selected?.id === proj.id ? S.primary : S.btn,
                    onClick: () => void actions2.loadProjectInbox(proj.id)
                  },
                  t2("projectViewInbox")
                )
              ]
            })
          )
        )
      ),
      selected ? h(ProjectInboxDetail, { project: selected, projectsState, t: t2, actions: actions2, uiWorkspace: ctx.uiWorkspace, closePanel: ctx.closePanel }) : null,
      isAdmin && selected ? h("div", { style: { marginTop: 12 } }, h(FeishuWebhookCard, {
        title: `${t2("feishuProjectOverride")} \u2014 ${selected.name}`,
        hint: t2("feishuNotifyHint"),
        entry: (notifyState?.data?.projects ?? {})[String(selected.id)],
        projectId: selected.id,
        projectName: selected.name,
        notifyState,
        t: t2,
        actions: actions2
      })) : null,
      isAdmin ? h(AdminProjectsManage, { projectsState, t: t2, actions: actions2 }) : null
    );
  }
  function projectBody(ctx, projectId) {
    return h(ProjectsBody, { ctx, projectId });
  }

  // src/client/tabs/index.js
  var TABS = [TODOS, OVERVIEW, AIAGENT, MODELS, USERS];
  var ALL_TABS = Object.fromEntries([...TABS, ACCOUNT].map((entry) => [entry.id, entry]));

  // src/client/rail.js
  function tabEntryFor(id, t2) {
    if (ALL_TABS[id]) return ALL_TABS[id];
    if (id?.startsWith("project:")) {
      const projectId = Number(id.slice("project:".length));
      return {
        id,
        needs: id,
        label: () => `${t2("tabProjects")} ${projectId}`,
        enter: (ctx) => void ctx.actions.loadProjects(),
        render: (ctx) => projectBody(ctx, projectId)
      };
    }
    return null;
  }
  function canOpenTab(id, viewer, gwMode) {
    const entry = tabEntryFor(id, (key) => key);
    if (!entry) return false;
    if (gwMode === "unpaired") return entry.id === "overview";
    return permits(viewer, entry.needs);
  }
  function projectMenusFor(viewer, rows, t2) {
    return (viewer?.projects ?? []).map((pid) => {
      const id = Number(pid);
      const row = (rows ?? []).find((item) => Number(item.id) === id);
      return { id: `project:${id}`, projectId: id, needs: `project:${id}`, label: () => row?.name ?? `${t2("tabProjects")} ${id}` };
    });
  }

  // src/client/notifications.js
  function detectNewTodos(prevIds, nextIds, topOpen = []) {
    if (!Array.isArray(prevIds) || !Array.isArray(nextIds)) return [];
    const known = new Set(prevIds.map(Number));
    const addedIds = nextIds.map(Number).filter((id) => !known.has(id));
    if (addedIds.length === 0) return [];
    const byId = new Map((topOpen ?? []).map((item) => [Number(item.id), item]));
    return addedIds.map((id) => byId.get(id) ?? { id, title: `#${id}`, creator: "" });
  }
  function detectIncomingTransfers(prevIds, nextIds, incomingTransfers = []) {
    if (!Array.isArray(prevIds) || !Array.isArray(nextIds)) return [];
    const known = new Set(prevIds.map(Number));
    const addedIds = nextIds.map(Number).filter((id) => !known.has(id));
    if (addedIds.length === 0) return [];
    const byId = new Map((incomingTransfers ?? []).map((item) => [Number(item.id), item]));
    return addedIds.map((id) => byId.get(id) ?? { id, title: `#${id}`, transfer_by: "" });
  }
  function detectCreatorCompletedTodos(prevIds, nextIds, doneTop = []) {
    if (!Array.isArray(prevIds) || !Array.isArray(nextIds)) return [];
    const known = new Set(prevIds.map(Number));
    const doneIds = nextIds.map(Number).filter((id) => !known.has(id));
    if (doneIds.length === 0) return [];
    const byId = new Map((doneTop ?? []).map((item) => [Number(item.id), item]));
    return doneIds.map((id) => byId.get(id) ?? { id, title: `#${id}`, assignee: "" });
  }
  function fireDesktopNote(title, body, onOpenTodos) {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
    try {
      const note = new Notification(title, { body });
      note.onclick = () => {
        try {
          if (typeof window !== "undefined" && typeof window.focus === "function") window.focus();
        } catch {
        }
        if (typeof onOpenTodos === "function") onOpenTodos();
      };
      return true;
    } catch {
      return false;
    }
  }
  function notifyNewTodos(added, t2, onOpenTodos) {
    if (!Array.isArray(added) || added.length === 0) return false;
    const first = added[0];
    const title = added.length === 1 ? `${t2("sidebarNewTodoTitle")}\uFF1A${first.title}` : `${t2("sidebarNewTodoTitle")}\uFF08${added.length}\uFF09`;
    const body = [
      first.title,
      first.creator ? `${t2("todoCreator")}: ${first.creator}` : null,
      added.length > 1 ? `\u2026 +${added.length - 1}` : null
    ].filter(Boolean).join(" \xB7 ");
    return fireDesktopNote(title, body, onOpenTodos);
  }
  function notifyIncomingTransfers(transfers, t2, onOpenTodos) {
    if (!Array.isArray(transfers) || transfers.length === 0) return false;
    const first = transfers[0];
    const title = transfers.length === 1 ? `${t2("sidebarTransferTodoTitle")}\uFF1A${first.title}` : `${t2("sidebarTransferTodoTitle")}\uFF08${transfers.length}\uFF09`;
    const body = [
      first.transfer_by ? `${first.transfer_by}` : null,
      first.transfer_note || first.title,
      transfers.length > 1 ? `\u2026 +${transfers.length - 1}` : null
    ].filter(Boolean).join(" \xB7 ");
    return fireDesktopNote(title, body, onOpenTodos);
  }
  function notifyCreatorCompletedTodos(completed, t2, onOpenTodos) {
    if (!Array.isArray(completed) || completed.length === 0) return false;
    const first = completed[0];
    const title = completed.length === 1 ? `${t2("sidebarCompletedTodoTitle")}\uFF1A${first.title}` : `${t2("sidebarCompletedTodoTitle")}\uFF08${completed.length}\uFF09`;
    const body = [
      first.assignee ? `${first.assignee}` : null,
      first.reply_summary || first.reply_text_preview || first.title,
      completed.length > 1 ? `\u2026 +${completed.length - 1}` : null
    ].filter(Boolean).join(" \xB7 ");
    return fireDesktopNote(title, body, onOpenTodos);
  }

  // src/client/panel.js
  function AccountChip({ auth, t: t2, onOpen }) {
    const signedIn = Boolean(auth?.ok);
    const name = signedIn ? String(auth.session.username) : "";
    return h(
      "button",
      {
        type: "button",
        className: "sd-btn",
        onClick: onOpen,
        title: signedIn ? `${name}\uFF08${auth.session.role ?? ""}\uFF09` : t2("signInHint"),
        "aria-label": signedIn ? `${t2("account")}\uFF1A${name}` : t2("signIn"),
        style: { ...S.btn, display: "inline-flex", alignItems: "center", gap: 4, padding: "4px 8px", fontSize: 11, maxWidth: 130 }
      },
      h("span", { "aria-hidden": true, style: { fontSize: 12 } }, signedIn ? "\u{1F464}" : "\u{1F511}"),
      h("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, signedIn ? name.slice(0, 10) : t2("signIn"))
    );
  }
  function SparkButton(props) {
    const t2 = props?.t ?? ((key) => key);
    const wide = props?.wide !== false;
    const [needsUpdate, setNeedsUpdate] = useState(null);
    const todosSlice = useSlice("todos");
    const projectsSlice = useSlice("projects");
    const seenIdsRef = useRef(null);
    const seenTransferIdsRef = useRef(null);
    const seenDoneCreatedIdsRef = useRef(null);
    const lastCheckAtRef = useRef(0);
    const openPanel = (targetTab = null) => {
      if (targetTab) actions.openTab(targetTab);
      traceStep("panel-open", targetTab ?? null);
      setOpen(true);
    };
    useEffect(() => {
      let alive = true;
      const check = async (force = false) => {
        const now = Date.now();
        if (!force && now - lastCheckAtRef.current < 1500) return;
        lastCheckAtRef.current = now;
        try {
          const res = await api("/spark-dash/api/plugin");
          if (!alive) return;
          const wanted = Boolean(res?.ok && (res.newer || res.pendingRestart));
          setNeedsUpdate(wanted ? { to: res.latest ?? res.current, pending: Boolean(res.pendingRestart) } : null);
        } catch {
        }
        try {
          const sum = await api("/spark-dash/api/todos/summary");
          if (!alive) return;
          if (sum?.ok) {
            const nextIds = Array.isArray(sum.myOpenIds) ? sum.myOpenIds : [];
            const nextTransferIds = Array.isArray(sum.incomingTransferIds) ? sum.incomingTransferIds : [];
            const nextDoneCreatedIds = Array.isArray(sum.myCreatedDoneIds) ? sum.myCreatedDoneIds : [];
            const topOpen2 = Array.isArray(sum.topOpen) ? sum.topOpen : [];
            const incomingTransfers = Array.isArray(sum.incomingTransfers) ? sum.incomingTransfers : [];
            const doneCreatedTop = Array.isArray(sum.myCreatedDoneTop) ? sum.myCreatedDoneTop : [];
            const added = detectNewTodos(seenIdsRef.current, nextIds, topOpen2);
            const newTransfers = detectIncomingTransfers(seenTransferIdsRef.current, nextTransferIds, incomingTransfers);
            const newDone = detectCreatorCompletedTodos(seenDoneCreatedIdsRef.current, nextDoneCreatedIds, doneCreatedTop);
            seenIdsRef.current = nextIds;
            seenTransferIdsRef.current = nextTransferIds;
            seenDoneCreatedIdsRef.current = nextDoneCreatedIds;
            if (newTransfers.length > 0) {
              notifyIncomingTransfers(newTransfers, t2, () => openPanel("todos"));
            } else if (added.length > 0) {
              notifyNewTodos(added, t2, () => openPanel("todos"));
            } else if (newDone.length > 0) {
              notifyCreatorCompletedTodos(newDone, t2, () => openPanel("todos"));
            }
            store.set("todos", {
              summary: {
                myOpenCount: Number(sum.myOpenCount ?? 0),
                myOverdueCount: Number(sum.myOverdueCount ?? 0),
                incomingTransferCount: Number(sum.incomingTransferCount ?? nextTransferIds.length),
                myBadgeCount: Number(sum.myBadgeCount ?? (sum.myOpenCount ?? 0) + nextTransferIds.length),
                adminPendingInboxCount: Number(sum.adminPendingInboxCount ?? 0),
                myOpenIds: nextIds,
                incomingTransferIds: nextTransferIds,
                incomingTransfers,
                myCreatedDoneIds: nextDoneCreatedIds,
                myCreatedDoneTop: doneCreatedTop,
                topOpen: topOpen2,
                createdOpenCount: Number(sum.createdOpenCount ?? 0),
                totalOpenCount: sum.totalOpenCount ?? null,
                canViewAll: Boolean(sum.canViewAll),
                username: sum.username ?? null
              }
            });
          }
        } catch {
        }
      };
      void check(true);
      const timer = window.setInterval(() => {
        if (typeof document === "undefined" || !document.hidden) void check(true);
      }, 2e4);
      const onFocus = () => void check(false);
      const onVis = () => {
        if (typeof document !== "undefined" && !document.hidden) void check(false);
      };
      if (typeof window.addEventListener === "function") window.addEventListener("focus", onFocus);
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", onVis);
      }
      return () => {
        alive = false;
        window.clearInterval(timer);
        if (typeof window.removeEventListener === "function") window.removeEventListener("focus", onFocus);
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
          document.removeEventListener("visibilitychange", onVis);
        }
      };
    }, []);
    const summary = todosSlice?.summary ?? {};
    const incomingTransferCount = Number(summary.incomingTransferCount ?? 0);
    const adminPendingInbox = Number(summary.adminPendingInboxCount ?? 0);
    const openTodos = Number(summary.myBadgeCount ?? (summary.myOpenCount ?? 0) + incomingTransferCount);
    const overdueTodos = Number(summary.myOverdueCount ?? 0);
    const topOpen = Array.isArray(summary.topOpen) ? summary.topOpen.slice(0, 2) : [];
    const todoBadgeText = openTodos > 99 ? "99+" : String(openTodos);
    const updateLabel = needsUpdate ? needsUpdate.pending ? t2("badgeRestart") : `${t2("badgeUpdate")} ${needsUpdate.to ?? ""}`.trim() : null;
    const tooltipParts = [t2("title")];
    if (openTodos > 0) {
      tooltipParts.push(
        `${openTodos} ${t2("todoBadgeHint")}${overdueTodos > 0 ? `\uFF08${t2("todoOverdue")} ${overdueTodos}\uFF09` : ""}`
      );
      if (topOpen[0]?.title) tooltipParts.push(topOpen[0].title);
    }
    if (updateLabel) {
      tooltipParts.push(
        needsUpdate.pending ? `${updateLabel}\uFF1A\u66F4\u65B0\u5DF2\u88C5\u597D\uFF0C${quitHint(t2)}\u540E\u91CD\u65B0\u6253\u5F00\u5373\u53EF\u751F\u6548` : updateLabel
      );
    }
    const titleText = tooltipParts.join(" \u2014 ");
    if (!wide) {
      return h(
        "button",
        {
          type: "button",
          className: "sd-btn",
          onClick: () => openPanel(openTodos > 0 ? "todos" : null),
          title: titleText,
          "aria-label": titleText,
          style: {
            ...S.btn,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "4px 6px",
            minWidth: 28,
            height: 28,
            position: "relative",
            ...needsUpdate ? { borderColor: C.bad, color: C.bad } : null
          }
        },
        h("span", { "aria-hidden": true, style: { fontSize: 13 } }, "\u26A1"),
        openTodos > 0 ? h(
          "span",
          {
            className: "sd-num",
            style: {
              position: "absolute",
              top: -5,
              right: -5,
              minWidth: 16,
              height: 16,
              padding: "0 4px",
              borderRadius: 99,
              background: C.bad,
              color: C.onPrimary,
              fontSize: 10,
              fontWeight: 700,
              lineHeight: "16px",
              textAlign: "center",
              boxSizing: "border-box"
            }
          },
          todoBadgeText
        ) : null,
        needsUpdate ? h("span", {
          title: updateLabel,
          style: {
            position: "absolute",
            top: -3,
            left: openTodos > 0 ? -3 : void 0,
            right: openTodos > 0 ? void 0 : -3,
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: C.warn
          }
        }) : null
      );
    }
    return h(
      "div",
      {
        className: "sd-card",
        style: {
          width: "100%",
          boxSizing: "border-box",
          border: `1px solid ${needsUpdate ? C.bad : C.line2}`,
          borderRadius: 10,
          background: C.layer1,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column"
        }
      },
      h(
        "button",
        {
          type: "button",
          className: "sd-btn",
          onClick: () => openPanel(null),
          title: titleText,
          "aria-label": titleText,
          style: {
            width: "100%",
            boxSizing: "border-box",
            border: "none",
            background: "transparent",
            color: C.text,
            font: "inherit",
            fontSize: 12.5,
            fontWeight: 600,
            padding: "7px 10px",
            display: "flex",
            alignItems: "center",
            gap: 6,
            cursor: "pointer",
            textAlign: "left"
          }
        },
        h("span", { "aria-hidden": true, style: { fontSize: 13, flex: "none" } }, "\u26A1"),
        h("span", { style: { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, t2("open")),
        needsUpdate ? h(
          "span",
          {
            title: updateLabel,
            style: {
              ...S.pill(C.warn),
              fontSize: 10,
              fontWeight: 600,
              padding: "0 5px",
              lineHeight: "16px",
              flex: "none"
            }
          },
          updateLabel
        ) : null,
        openTodos > 0 ? h(
          "span",
          {
            className: "sd-num",
            title: `${openTodos} ${t2("todoBadgeHint")}${overdueTodos > 0 ? ` \xB7 ${t2("todoOverdue")} ${overdueTodos}` : ""}`,
            style: {
              minWidth: 18,
              height: 18,
              padding: "0 5px",
              borderRadius: 99,
              background: C.bad,
              color: C.onPrimary,
              fontSize: 10.5,
              fontWeight: 700,
              lineHeight: "18px",
              textAlign: "center",
              flex: "none",
              boxSizing: "border-box"
            }
          },
          todoBadgeText
        ) : null
      ),
      openTodos > 0 && topOpen.length > 0 ? h(
        "button",
        {
          type: "button",
          className: "sd-btn",
          onClick: () => openPanel("todos"),
          title: t2("sidebarOpenTodos"),
          "aria-label": t2("sidebarOpenTodos"),
          style: {
            width: "100%",
            boxSizing: "border-box",
            border: "none",
            borderTop: `1px solid ${C.line}`,
            background: "transparent",
            color: C.dim,
            font: "inherit",
            fontSize: 11.5,
            padding: "6px 10px 7px",
            display: "flex",
            flexDirection: "column",
            gap: 4,
            cursor: "pointer",
            textAlign: "left"
          }
        },
        topOpen.map(
          (item) => h(
            "div",
            {
              key: item.id,
              style: {
                display: "flex",
                alignItems: "center",
                gap: 5,
                width: "100%",
                minWidth: 0
              }
            },
            h("span", {
              "aria-hidden": true,
              style: {
                width: 5,
                height: 5,
                borderRadius: "50%",
                flex: "none",
                background: item.overdue || item.priority === "high" ? C.bad : C.brand
              }
            }),
            h(
              "span",
              {
                style: {
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: C.text
                }
              },
              item.project_name ? `[${item.project_name}] ${item.title}` : item.title
            ),
            item.due_date ? h(
              "span",
              {
                className: "sd-num",
                style: {
                  flex: "none",
                  fontSize: 10,
                  color: item.overdue ? C.bad : C.tertiary,
                  fontWeight: item.overdue ? 600 : 400
                }
              },
              item.due_date.slice(5)
            ) : null
          )
        )
      ) : null,
      adminPendingInbox > 0 ? h("button", {
        type: "button",
        className: "sd-btn",
        onClick: () => openPanel((projectsSlice.rows ?? []).length ? `project:${Number(projectsSlice.rows[0].id)}` : "todos"),
        style: { width: "100%", boxSizing: "border-box", border: "none", borderTop: `1px solid ${C.line}`, background: "transparent", color: C.dim, font: "inherit", fontSize: 11, padding: "5px 10px", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }
      }, h("span", null, t2("sidebarPendingInbox")), h("span", { className: "sd-num", style: S.pill(C.warn) }, String(adminPendingInbox))) : null
    );
  }
  function SparkPage(props) {
    const t2 = props?.t ?? ((key) => key);
    setTranslator(t2);
    const open = useIsOpen();
    const ui = useSlice("ui");
    const gateway = useSlice("gateway").data;
    const status = useSlice("status");
    const auth = useSlice("auth");
    const plugin = useSlice("plugin");
    const models = useSlice("models");
    const deploy = useSlice("deploy");
    const feedback = useSlice("feedback");
    const todos = useSlice("todos");
    const projectsSlice = useSlice("projects");
    const gw = gateway;
    const previewMember = gw?.mode !== "member" && ui.preview === "member";
    const memberView = gw?.mode === "member" || previewMember;
    const sessionMenus = auth.session?.menus;
    const viewer = {
      member: memberView,
      admin: gw?.mode !== "member" && !previewMember,
      roles: memberView ? ["member"] : ["member", "admin"],
      menus: previewMember ? [] : Array.isArray(sessionMenus) ? sessionMenus : null,
      projects: previewMember ? [] : Array.isArray(auth.session?.projects) ? auth.session.projects : [],
      // Fail closed: the role table is only a rendering aid for an unpaired desktop.
      roleFallback: !previewMember && !auth.session?.ok
    };
    const canMetrics = permits(viewer, "menu.overview");
    const tab = ui.tab;
    const setTab = (id) => actions.openTab(id);
    const host = status.row?.host?.alias ?? ui.hostChoice ?? void 0;
    const ctx = { t: t2, store, actions, viewer, host, uiWorkspace: props?.uiWorkspace ?? null, closePanel: () => setOpen(false) };
    const pluginInfo = plugin.info;
    const load = actions.loadStatus;
    const loadHistory = actions.loadBenchHistory;
    const loadDashboard = actions.loadDashboard;
    const checkPlugin = actions.checkPlugin;
    const loadAuth = actions.loadAuth;
    const loadGateway = actions.loadGateway;
    const loadUsage = actions.loadUsage, loadSites = actions.loadSites;
    const loadTodoSummary = actions.loadTodoSummary;
    const loadAll = actions.loadAll;
    useEffect(() => {
      ensurePanelCss();
    }, []);
    useEffect(() => {
      if (!open) return;
      loadAll();
      if (canMetrics) void loadDashboard();
      void checkPlugin();
      void loadAuth();
      void loadGateway();
      void loadUsage();
      void loadSites();
      void loadTodoSummary();
      const onKey = (event) => {
        if (event.key === "Escape") setOpen(false);
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [open]);
    useEffect(() => {
      if (!open) return;
      const timer = window.setInterval(() => {
        if (!document.hidden) void checkPlugin();
      }, 6e4);
      return () => window.clearInterval(timer);
    }, [open]);
    useEffect(() => {
      if (open) traceStep("panel-rendered");
    }, [open]);
    useEffect(() => {
      if (!open || !canMetrics) return void 0;
      return pollDashboard({ load: loadDashboard });
    }, [open, loadDashboard, canMetrics]);
    const menusKey = listKey(viewer.menus), projectsKey = listKey(viewer.projects);
    useEffect(() => {
      if (!open) return;
      const id = tab && canOpenTab(tab, viewer, gw?.mode) ? tab : "todos";
      const entry = tabEntryFor(id, t2);
      if (entry?.enter) void entry.enter(ctx);
      if (gw?.mode !== "unpaired" && (viewer.projects ?? []).length > 0) void actions.loadProjects();
    }, [open, tab, menusKey, projectsKey]);
    useEffect(() => {
      const job = models.switchJob;
      if (!job || job.state !== "running") return;
      const timer = window.setInterval(() => void actions.pollSwitchJob(job), 2500);
      return () => window.clearInterval(timer);
    }, [models.switchJob]);
    useEffect(() => {
      const job = models.updateJob;
      if (!job || job.state !== "running") return;
      const timer = window.setInterval(() => void actions.pollUpdateJob(job), 2500);
      return () => window.clearInterval(timer);
    }, [models.updateJob]);
    useEffect(() => {
      const job = deploy.job;
      if (!job || job.state !== "running") return;
      const timer = window.setInterval(() => void actions.pollDeployJob(job), 2500);
      return () => window.clearInterval(timer);
    }, [deploy.job]);
    if (!open) return null;
    const noteText = (note) => note ? note.key ? t2(note.key) : note.text : null;
    const upgradeNeeded = Boolean(pluginInfo?.ok && pluginInfo.newer);
    const restartNeeded = Boolean(pluginInfo?.pendingRestart);
    const showUpgradeBanner = Boolean(pluginInfo?.ok && (upgradeNeeded || restartNeeded));
    const authGate = h(
      "div",
      { style: { maxWidth: 460, padding: "12px 4px" } },
      h("div", { style: { fontSize: 17, fontWeight: 600, marginBottom: 8 } }, auth.mode === "login" ? t2("signIn") : t2("signUp")),
      h("div", { style: { ...S.dim, marginBottom: 12, fontSize: 12 } }, `${t2("updateChannel")}\uFF1A${auth.session?.config ?? gw?.baseURL ?? "ai.cangjiyuncang.cn/spark-dash-gateway"}`),
      h(Field, { label: t2("username"), value: auth.form.username, onChange: (value) => actions.setAuthForm({ username: value }) }),
      h(PasswordField, {
        label: t2("password"),
        value: auth.form.password,
        onChange: (value) => actions.setAuthForm({ password: value }),
        t: t2,
        styles: S
      }),
      auth.error ? h("div", { style: { ...S.err, marginBottom: 8 } }, auth.error) : null,
      auth.note ? h("div", { style: { marginBottom: 8, color: C.okc, fontSize: 12 } }, auth.note) : null,
      h(
        "div",
        { style: { display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" } },
        h("button", { type: "button", style: S.primary, disabled: auth.busy, onClick: () => void actions.submitAuth() }, auth.busy ? t2("loading") : auth.mode === "login" ? t2("signIn") : t2("signUp")),
        h(
          "button",
          {
            type: "button",
            style: S.btn,
            onClick: () => {
              actions.setAuthMode(auth.mode === "login" ? "register" : "login");
              store.set("auth", { error: null });
            }
          },
          auth.mode === "login" ? t2("signUp") : t2("signIn")
        )
      )
    );
    const needsAuth = gw?.mode !== "admin" && !auth.session?.ok;
    const restartDialog = ui.restartOpen ? h(
      "div",
      {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 11 }
      },
      h(
        "div",
        { style: { ...S.card, width: 420, maxWidth: "90vw", display: "flex", flexDirection: "column", gap: 10 } },
        h("div", { style: { fontWeight: 600 } }, t2("restartTitle")),
        h("div", { style: { ...S.dim, fontSize: 12, lineHeight: 1.5 } }, ui.restartRunning > 0 ? `${ui.restartRunning} ${t2("restartRunning")}` : t2("restartWarn")),
        ui.restartNote ? h("div", { style: { fontSize: 11, color: ui.restartNote.tone === "ok" ? C.okc : C.bad } }, noteText(ui.restartNote)) : null,
        h(
          "div",
          { style: { display: "flex", gap: 8, justifyContent: "flex-end" } },
          h("button", { type: "button", style: S.btn, onClick: () => store.set("ui", { restartOpen: false }) }, t2("cancel")),
          h(
            "button",
            { type: "button", style: { ...S.primary, background: C.bad }, onClick: () => void actions.restartApp(ui.restartRunning > 0) },
            ui.restartRunning > 0 ? t2("restartConfirm") : t2("restartApp")
          )
        )
      )
    ) : null;
    const feedbackDialog = feedback.open ? h(
      "div",
      {
        style: {
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,0.35)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 10
        }
      },
      h(
        "div",
        { style: { ...S.card, width: 420, maxWidth: "90vw", display: "flex", flexDirection: "column", gap: 8 } },
        h("div", { style: { fontWeight: 600 } }, t2("feedbackTitle")),
        h("textarea", {
          value: feedback.text,
          onChange: (event) => store.set("feedback", { text: event.target.value }),
          placeholder: t2("feedbackPlaceholder"),
          rows: 5,
          style: { ...S.input, width: "100%", resize: "vertical" }
        }),
        h("div", { style: { ...S.dim, fontSize: 11 } }, t2("feedbackHint")),
        h(
          "div",
          { style: { display: "flex", gap: 8, justifyContent: "flex-end" } },
          h("button", { type: "button", style: S.btn, onClick: () => store.set("feedback", { open: false }) }, t2("cancel")),
          h(
            "button",
            {
              type: "button",
              style: S.primary,
              disabled: feedback.busy,
              onClick: async () => {
                const text = feedback.text.trim();
                store.set("feedback", { open: false, text: "" });
                await actions.sendFeedback(text || "manual report");
              }
            },
            t2("feedbackSubmit")
          )
        )
      )
    ) : null;
    const projectMenus = gw?.mode === "unpaired" ? [] : projectMenusFor(viewer, projectsSlice.visible ?? projectsSlice.rows, t2);
    const TAB_BODIES = Object.fromEntries(Object.entries(ALL_TABS).map(([id, entry]) => [id, entry.render]));
    const entryFor = (id) => tabEntryFor(id, t2);
    const railTabs = [
      ...TABS.filter((entry) => gw?.mode === "unpaired" ? entry.id === "overview" : permits(viewer, entry.needs)),
      ...projectMenus.filter((entry) => permits(viewer, entry.needs))
    ];
    const activeTab = tab && canOpenTab(tab, viewer, gw?.mode) ? tab : "todos";
    const activeEntry = entryFor(activeTab);
    const body = needsAuth ? authGate : (activeEntry?.render ?? TAB_BODIES.todos)(ctx);
    return h(
      "div",
      { style: S.sheet, role: "presentation", onClick: (event) => {
        if (event.target === event.currentTarget) setOpen(false);
      } },
      h(
        "div",
        { style: S.card, role: "dialog", "aria-modal": true, "aria-label": t2("title") },
        restartDialog,
        feedbackDialog,
        h(
          "div",
          { style: S.head },
          h("h2", { style: { margin: 0, fontSize: 15, fontWeight: 600 } }, `${t2("title")} \xB7 ${BUNDLE}`),
          previewMember ? h("span", { style: S.pill(C.warn) }, t2("previewBadge")) : null,
          status.row?.host?.alias ? h(
            "select",
            {
              value: status.row.host.alias,
              onChange: (event) => {
                store.set("ui", { hostChoice: event.target.value });
                store.set("status", { row: null });
                void load();
              },
              style: { ...S.btn, paddingRight: 8 }
            },
            (status.row.hosts ?? []).map((choice) => h("option", { key: choice.alias, value: choice.alias }, `${choice.alias} (${choice.host})`))
          ) : null,
          h("span", { style: { flex: 1 } }),
          // The account lives in this panel's own status bar, not the DSH shell:
          // it is this panel's session, and it must not clutter the harness UI.
          AccountChip({ auth: auth.session, t: t2, onOpen: () => setTab("accounts") }),
          // Owner only: flip the page to the member view and back, for checking a
          // colleague's screen (or developing one) without a second account.
          gw?.mode !== "member" ? h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: { ...S.btn, ...previewMember ? { borderColor: C.warn, color: C.warn, fontWeight: 600 } : null },
              title: t2("previewHint"),
              onClick: () => actions.setPreview(previewMember ? null : "member")
            },
            previewMember ? t2("previewExit") : t2("previewEnter")
          ) : null,
          // The upgrade action sits with refresh: it is a top-level action, not a
          // detail of one tab, and a red button there is the most visible place.
          h("span", { style: { ...S.mono, fontSize: 11, color: C.dim } }, `v${pluginInfo?.running ?? BUNDLE}`),
          pluginInfo?.ok && pluginInfo.newer && pluginInfo.installed !== false ? h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: { ...S.primary, background: C.bad },
              disabled: plugin.busy,
              onClick: () => void actions.applyPluginUpdate(),
              title: `${t2("updateAvailable")} v${pluginInfo.latest}`
            },
            plugin.busy ? t2("updating") : `${t2("upgradeNow")} v${pluginInfo.latest}`
          ) : pluginInfo?.pendingRestart ? h("span", { style: { color: C.warn, fontSize: 12 } }, `${quitHint(t2)}\u540E\u91CD\u65B0\u6253\u5F00`) : null,
          h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              onClick: () => void checkPlugin(),
              disabled: plugin.busy,
              title: t2("checkUpdate")
            },
            "\u27F3"
          ),
          h(
            "button",
            {
              type: "button",
              className: "sd-btn",
              style: S.btn,
              disabled: feedback.busy,
              title: t2("feedbackHint"),
              onClick: () => store.set("feedback", { open: true })
            },
            t2("feedback")
          ),
          h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => {
            void load();
            void loadHistory();
          }, disabled: status.busy }, t2("refresh")),
          h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => setOpen(false) }, t2("close"))
        ),
        feedback.note ? h("div", { style: { padding: "4px 12px", fontSize: 11, color: feedback.note.tone === "ok" ? C.okc : C.bad } }, noteText(feedback.note)) : null,
        showUpgradeBanner ? h(
          "div",
          { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "6px 12px", borderBottom: `1px solid ${C.warn}`, background: "rgba(245,166,35,0.08)", fontSize: 11.5 } },
          h(
            "span",
            { style: { color: C.warn } },
            upgradeNeeded ? fill(t2("upgradeAvailable"), { version: pluginInfo.latest }) : t2("restartApply")
          ),
          upgradeNeeded ? h(
            "button",
            { type: "button", className: "sd-btn", style: S.btn, disabled: plugin.busy, onClick: () => void actions.applyPluginUpdate() },
            plugin.busy ? t2("updating") : t2("upgradeNow")
          ) : null,
          restartNeeded ? h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => store.set("ui", { restartOpen: true }) }, t2("restartApp")) : null,
          pluginInfo?.backup ? h("button", { type: "button", className: "sd-btn", style: S.btn, onClick: () => void actions.rollbackPlugin() }, `${t2("rollbackTo")} v${pluginInfo.backup}`) : null
        ) : null,
        h(
          "div",
          { style: S.tabs },
          (needsAuth ? [] : railTabs).map(({ id }) => {
            const openTodos = id === "todos" ? Number(todos.summary?.myBadgeCount ?? (todos.summary?.myOpenCount ?? 0) + (todos.summary?.incomingTransferCount ?? 0)) : 0;
            const projRow = id.startsWith("project:") ? (projectsSlice.rows ?? []).find((item) => `project:${Number(item.id)}` === id) : null;
            const pendingInbox = projRow ? Number(projRow.pendingRequirements ?? 0) + Number(projRow.pendingBugs ?? 0) : 0;
            const badgeCount = id === "todos" ? openTodos : pendingInbox;
            const overdueTodos = id === "todos" ? Number(todos.summary?.myOverdueCount ?? 0) : 0;
            return h(
              "button",
              {
                key: id,
                type: "button",
                className: "sd-tab",
                style: { ...S.tab(activeTab === id), display: "inline-flex", alignItems: "center", gap: 5 },
                onClick: () => setTab(id)
              },
              (railTabs.find((entry) => entry.id === id)?.label ?? entryFor(id)?.label ?? (() => id))(t2),
              badgeCount > 0 ? h("span", { className: "sd-num", style: { ...S.pill(overdueTodos > 0 ? C.bad : id.startsWith("project:") ? C.warn : C.brand), fontSize: 10.5, fontWeight: 600, lineHeight: "15px", padding: "0 5px" } }, badgeCount > 99 ? "99+" : String(badgeCount)) : null
            );
          })
        ),
        h(
          "div",
          { style: S.body },
          status.row?.version && featureLevel(status.row.version) !== featureLevel(BUNDLE) ? h(
            "div",
            {
              style: {
                marginBottom: 12,
                padding: "6px 10px",
                borderRadius: 8,
                border: `1px solid ${C.warn}`,
                color: C.warn,
                fontSize: 12
              }
            },
            fill(t2("hostStale"), { host: status.row.version, page: BUNDLE })
          ) : null,
          status.error ? h("div", { style: { ...S.err, marginBottom: 12 } }, `${t2("error")}: ${status.error}`) : null,
          status.busy && !status.row ? h("div", { style: S.dim }, t2("loading")) : body
        )
      )
    );
  }

  // src/client/index.js
  window.__ModuleLoader__.load({
    id: "dsh-spark-dash",
    factory(require2) {
      const React2 = require2("react");
      setReact(React2);
      return {
        inject: ["slots", "locale", "uiWorkspace"],
        __internals: { Card, ModelRows, DashboardPanel, Kpi, PANEL_CSS, DICT, section: sectionEl, fill, styles: S, tabs: { TABS, ALL_TABS, projectBody }, store, usageSparkline, permits, permissions: { permits, MENU_IDS, PERMISSIONS, MENUS }, UsersBody, filterUsersList, buildTodoAiPrompt, buildProjectItemAiPrompt, handOffToAi, detectNewTodos, notifyNewTodos, detectIncomingTransfers, notifyIncomingTransfers, detectCreatorCompletedTodos, notifyCreatorCompletedTodos, ConfirmGate, listKey, actions, confirm: { LEVELS, confirmPayload, levelOf, modelDisplayName, nameMatches, repoNameFromUrl } },
        apply(ctx) {
          ensurePanelCss();
          ctx.effect(() => ctx.locale.register("sparkDash", "en", DICT.en));
          ctx.effect(() => ctx.locale.register("sparkDash", "zh", DICT.zh));
          const t2 = ctx.locale.bind("sparkDash");
          ctx.slots.inject(
            "sidebar.footer.action",
            () => ctx.slots.register(
              { name: "sidebar.footer.action", id: "spark-dash-open", order: 30 },
              (props) => h(SparkButton, { ...props, t: t2 })
            )
          );
          ctx.slots.inject(
            "shell.overlay",
            () => ctx.slots.register(
              { name: "shell.overlay", id: "spark-dash-panel", order: 40 },
              (props) => h(PanelBoundary, { t: t2 }, h(SparkPage, { ...props, t: t2, uiWorkspace: optionalService(ctx, "uiWorkspace") }))
            )
          );
          ctx.slots.inject(
            "shell.overlay",
            () => ctx.slots.register({ name: "shell.overlay", id: `spark-dash-probe-${BUNDLE}`, order: 99 }, () => null)
          );
        }
      };
    }
  });
})();
