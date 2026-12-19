import plugin from '../../lib/plugins/plugin.js'
import {
  handleAccounts,
  handleChoose,
  handleClearAuth,
  handleHelp,
  handleImport,
  handleReport,
  handleSwitch,
  handleTextTargetShim,
  handleUpdate,
} from './apps/gacha.js'

export class GenshinGachaPlugin extends plugin {
  constructor() {
    super({
      name: '原神祈愿分析',
      dsc: '原神祈愿记录导入与分析',
      event: 'message',
      priority: 1,
      rule: [
        {
          reg: '^[#/]?(?:原神)?抽卡(?:导入|扫码)(?:\\s*[&＆@＠].*)?$',
          fnc: 'importGacha',
        },
        {
          reg: '^[#/]?(?:原神)?抽卡选择\\s*\\d+$',
          fnc: 'chooseRole',
        },
        {
          reg: '^[#/]?(?:原神)?抽卡更新(?:\\s*[&＆@＠].*|\\s+.+)?$',
          fnc: 'updateGacha',
        },
        {
          reg: '^[#/]?(?:原神)?抽卡报告(?:\\s*[&＆@＠].*|\\s+.+)?$',
          fnc: 'reportGacha',
        },
        {
          reg: '^[#/]?(?:原神)?抽卡账号(?:\\s*[&＆@＠].*|\\s+.+)?$',
          fnc: 'accounts',
        },
        {
          reg: '^[#/]?(?:原神)?抽卡切换(?:\\s+.*)?$',
          fnc: 'switchAccount',
        },
        {
          reg: '^[#/]?(?:原神)?抽卡清除授权$',
          fnc: 'clearAuth',
        },
        {
          reg: '^[#/]?(?:原神)?抽卡帮助$',
          fnc: 'help',
        },
        {
          reg: '^[#/／].*[&＆＠@]|^[&＆＠@]',
          fnc: 'textTargetShim',
          log: false,
        },
      ],
    })
  }

  async importGacha(e) {
    return handleImport(this, e)
  }

  async chooseRole(e) {
    return handleChoose(this, e)
  }

  async updateGacha(e) {
    return handleUpdate(this, e)
  }

  async reportGacha(e) {
    return handleReport(this, e)
  }

  async accounts(e) {
    return handleAccounts(this, e)
  }

  async switchAccount(e) {
    return handleSwitch(this, e)
  }

  async clearAuth(e) {
    return handleClearAuth(this, e)
  }

  async help(e) {
    return handleHelp(this, e)
  }

  async textTargetShim(e) {
    return handleTextTargetShim(this, e)
  }
}
