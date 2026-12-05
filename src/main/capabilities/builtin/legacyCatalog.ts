// AUTO-GENERATED from legacy adapter on 2026-12-06.
// Static compatibility cards so builtin capabilities no longer depend on legacy registry scanning.
import type { CapabilityDescriptor } from '../../../shared/capabilities'

export const LEGACY_COMPAT_CAPABILITY_DESCRIPTORS: CapabilityDescriptor[] = [
  {
    "schemaVersion": 1,
    "id": "builtin/file-ops@0.0.1",
    "slug": "file-ops",
    "name": "文件操作",
    "description": "在白名单 staging 目录读写文本文件。",
    "domain": "action",
    "kind": "tool",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "写文件",
        "读文件",
        "保存到",
        "导出到"
      ],
      "modes": [
        "dispatched"
      ]
    },
    "input": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "操作类型",
          "enum": [
            "read",
            "write",
            "list"
          ]
        },
        "path": {
          "type": "string",
          "description": "相对 staging 的路径，如 notes/todo.txt"
        },
        "content": {
          "type": "string",
          "description": "write 时的文本内容"
        }
      },
      "required": [
        "action",
        "path"
      ]
    },
    "permissions": [
      "engine_read",
      "data_write"
    ],
    "limits": {
      "timeoutMs": 15000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "model",
      "fallback": "router",
      "allowRepeatPerTurn": false,
      "toolName": "file_ops"
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/file-ops@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.908Z"
    },
    "ui": {
      "group": "action"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/voice-pipeline@0.1.0",
    "slug": "voice-pipeline",
    "name": "语音管线",
    "description": "语音对话管线：ASR (sherpa-onnx) + 可选 TTS。主聊天 / 工作页 / 剧院共用一个识别口。",
    "domain": "action",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "keywords": []
    },
    "permissions": [
      "readonly",
      "network_outbound"
    ],
    "limits": {
      "timeoutMs": 15000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/voice-pipeline@0.1.0"
    },
    "version": "0.1.0",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.863Z"
    },
    "ui": {
      "group": "action"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/media-co-watch@0.0.1",
    "slug": "media-co-watch",
    "name": "共同观影/听歌",
    "description": "【Preview · W8 加深】关键词触发共娱句；Windows 上会按需读取 SMTC 曲名/标题并写入回复，无会话时用通用陪伴句。",
    "domain": "communication",
    "kind": "prompt",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "在听",
        "在看",
        "追剧",
        "看电影",
        "听歌",
        "音乐"
      ],
      "modes": [
        "dispatched"
      ]
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 5000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/media-co-watch@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.920Z"
    },
    "ui": {
      "group": "communication"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/plan-document@1.0.0",
    "slug": "plan-document",
    "name": "计划书",
    "description": "为用户撰写可保存的 Markdown 计划书（目标、分步任务、风险与下一步）。",
    "domain": "creation",
    "kind": "tool",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [
        "/plan",
        "/计划"
      ],
      "keywords": [
        "计划",
        "计划书",
        "规划",
        "安排",
        "行程"
      ],
      "modes": [
        "dispatched"
      ]
    },
    "input": {
      "type": "object",
      "properties": {
        "topic": {
          "type": "string",
          "description": "计划主题，从用户原话提取"
        }
      },
      "required": [
        "topic"
      ]
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 120000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "model",
      "fallback": "router",
      "allowRepeatPerTurn": false,
      "toolName": "generate_plan"
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/plan-document@1.0.0"
    },
    "version": "1.0.0",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.868Z"
    },
    "ui": {
      "group": "creation"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/dream-generator@0.0.1",
    "slug": "dream-generator",
    "name": "梦境生成器",
    "description": "用记忆碎片与情绪生成短梦境故事。",
    "domain": "creation",
    "kind": "tool",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "梦境",
        "做梦",
        "昨夜梦",
        "睡前故事"
      ],
      "modes": [
        "dispatched"
      ]
    },
    "input": {
      "type": "object",
      "properties": {
        "mood": {
          "type": "string",
          "description": "可选情绪基调"
        }
      },
      "required": []
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 30000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "model",
      "fallback": "router",
      "allowRepeatPerTurn": false,
      "toolName": "generate_dream"
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/dream-generator@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.904Z"
    },
    "ui": {
      "group": "creation"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/fun-profile@0.0.1",
    "slug": "fun-profile",
    "name": "趣味档案生成",
    "description": "基于已授权记忆生成宠溺/调侃风趣味小传。",
    "domain": "creation",
    "kind": "tool",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "趣味档案",
        "小传",
        "我的人设",
        "档案"
      ],
      "modes": [
        "dispatched"
      ]
    },
    "input": {
      "type": "object",
      "properties": {
        "tone": {
          "type": "string",
          "description": "宠溺 或 调侃，默认按亲密度"
        }
      },
      "required": []
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 30000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "model",
      "fallback": "router",
      "allowRepeatPerTurn": false,
      "toolName": "generate_fun_profile"
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/fun-profile@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.901Z"
    },
    "ui": {
      "group": "creation"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/drink-water-reminder@0.0.1",
    "slug": "drink-water-reminder",
    "name": "喝水提醒",
    "description": "白天按间隔轻量提醒喝水；尊重勿扰与频控。",
    "domain": "health",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "喝水",
        "口渴",
        "补水"
      ],
      "modes": [
        "autonomous"
      ]
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 5000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/drink-water-reminder@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.876Z"
    },
    "ui": {
      "group": "health"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/sedentary-reminder@0.0.1",
    "slug": "sedentary-reminder",
    "name": "久坐提醒",
    "description": "每 15 分钟检查；伴侣语气轻提醒起身活动",
    "domain": "health",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "久坐",
        "起来",
        "休息",
        "伸展"
      ],
      "modes": [
        "autonomous"
      ]
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 5000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/sedentary-reminder@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.873Z"
    },
    "ui": {
      "group": "health"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/late-night-reminder@0.0.1",
    "slug": "late-night-reminder",
    "name": "深夜提醒",
    "description": "深夜窗口内轻量提醒休息；对陌生人不触发。",
    "domain": "health",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "睡觉",
        "休息",
        "熬夜",
        "深夜"
      ],
      "modes": [
        "autonomous"
      ]
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 5000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/late-night-reminder@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.882Z"
    },
    "ui": {
      "group": "health"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/focus-mode-sync@0.0.1",
    "slug": "focus-mode-sync",
    "name": "专注模式联动",
    "description": "Windows 专注助手开启时自动 globalDnd，关闭后恢复。",
    "domain": "health",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "专注",
        "勿扰",
        "focus"
      ],
      "modes": [
        "autonomous"
      ]
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 8000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/focus-mode-sync@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.889Z"
    },
    "ui": {
      "group": "health"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/weather-sense@0.0.1",
    "slug": "weather-sense",
    "name": "天气感知",
    "description": "Open-Meteo 定时更新天气缓存；对话中可引用当地天气；Ackem 基础能力，始终启用",
    "domain": "info",
    "kind": "tool",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [
        "/weather",
        "/天气"
      ],
      "keywords": [
        "天气",
        "下雨",
        "温度",
        "冷不冷",
        "带伞",
        "气温"
      ],
      "modes": [
        "autonomous"
      ]
    },
    "input": {
      "type": "object",
      "properties": {
        "city": {
          "type": "string",
          "description": "地点名称（城市、省、地区等），由 LLM 从用户消息推断"
        },
        "query": {
          "type": "string",
          "description": "可选：未能明确拆出地名时，传入用户原话或关键片段，由地理编码 API 解析"
        }
      },
      "required": []
    },
    "permissions": [
      "engine_read",
      "network_outbound",
      "data_write"
    ],
    "limits": {
      "timeoutMs": 30000
    },
    "risk": "normal",
    "exposeToModel": true,
    "invocation": {
      "primary": "model",
      "fallback": "router",
      "allowRepeatPerTurn": false,
      "toolName": "get_weather"
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/weather-sense@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.884Z"
    },
    "ui": {
      "group": "info"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/knowledge-presentation@1.0.0",
    "slug": "knowledge-presentation",
    "name": "知识整理",
    "description": "大模型知识整理纸面卡 + 伴侣短评（不联网、无参考链接）；Ackem 基础能力，始终启用",
    "domain": "info",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "keywords": []
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 15000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/knowledge-presentation@1.0.0"
    },
    "version": "1.0.0",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.856Z"
    },
    "ui": {
      "group": "info"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/growth-unlock@0.0.1",
    "slug": "growth-unlock",
    "name": "成长与解锁",
    "description": "亲密度里程碑解锁纪念反馈。",
    "domain": "system",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "成长",
        "解锁"
      ],
      "modes": [
        "engine_event"
      ]
    },
    "permissions": [
      "engine_read",
      "data_write"
    ],
    "limits": {
      "timeoutMs": 5000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/growth-unlock@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.917Z"
    },
    "ui": {
      "group": "system"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/offline-thought@0.1.0",
    "slug": "offline-thought",
    "name": "离线思绪",
    "description": "应用退出时生成未送达的离线思绪，下次启动注入。",
    "domain": "system",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "离线",
        "思绪",
        "再见"
      ],
      "modes": [
        "autonomous"
      ]
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 10000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/offline-thought@0.1.0"
    },
    "version": "0.1.0",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.892Z"
    },
    "ui": {
      "group": "system"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/theme-toggle@0.0.1",
    "slug": "theme-toggle",
    "name": "亮色/暗色主题",
    "description": "切换 Ackem UI 日光/暗室主题（调用内置 setUiTheme）。",
    "domain": "system",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "keywords": []
    },
    "permissions": [
      "readonly"
    ],
    "limits": {
      "timeoutMs": 15000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/theme-toggle@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.861Z"
    },
    "ui": {
      "group": "system"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/foreground-detect@0.0.1",
    "slug": "foreground-detect",
    "name": "前台窗口感知",
    "description": "读取前台窗口标题，供 ExtensionPolicy 在会议/演示/专注时抑制久坐与喝水提醒；默认关闭，需在扩展中心启用",
    "domain": "system",
    "kind": "service",
    "source": "builtin",
    "activation": "on_demand",
    "triggers": {
      "keywords": []
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 15000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/foreground-detect@0.0.1"
    },
    "version": "0.0.1",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.865Z"
    },
    "ui": {
      "group": "system"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/emergency-companion@1.0.0",
    "slug": "emergency-companion",
    "name": "应急陪伴模式",
    "description": "检测 distress 关键词后进入温柔应急陪伴模式（非心理治疗）；Ackem 基础能力，始终启用",
    "domain": "system",
    "kind": "prompt",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "explicit": [],
      "keywords": [
        "崩溃",
        "焦虑",
        "难过",
        "害怕",
        "受不了",
        "撑不住",
        "好难受",
        "睡不着",
        "好怕",
        "应急"
      ],
      "modes": [
        "dispatched"
      ]
    },
    "permissions": [
      "engine_read"
    ],
    "limits": {
      "timeoutMs": 5000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/emergency-companion@1.0.0"
    },
    "version": "1.0.0",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.870Z"
    },
    "ui": {
      "group": "system"
    }
  },
  {
    "schemaVersion": 1,
    "id": "builtin/desktop-companion@0.1.0",
    "slug": "desktop-companion",
    "name": "桌面陪伴",
    "description": "时段感知、在场模式、主动消息与系统通知",
    "domain": "system",
    "kind": "service",
    "source": "builtin",
    "activation": "active",
    "triggers": {
      "keywords": []
    },
    "permissions": [
      "engine_read",
      "system_notification"
    ],
    "limits": {
      "timeoutMs": 15000
    },
    "risk": "normal",
    "exposeToModel": false,
    "invocation": {
      "primary": "router",
      "allowRepeatPerTurn": false
    },
    "runtime": {
      "type": "inprocess",
      "engine": "ackem",
      "legacyId": "ackem/desktop-companion@0.1.0"
    },
    "version": "0.1.0",
    "authoring": {
      "by": "builtin",
      "createdAt": "2026-12-05T12:32:05.859Z"
    },
    "ui": {
      "group": "system"
    }
  }
]
