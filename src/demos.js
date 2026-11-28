// 示範資料（虛構）。抽成純資料，讓測試可以固定日期對 evaluate() 做快照比對。
import { toISODate } from './rules.js';

export function demoData(which, now = new Date()) {
  const y = now.getFullYear();
  if (which === 'A') return {
    answers: { personal: 'no', receipt: 'yes', sealok: 'yes', badge: 'yes', letter: 'yes', pressure: 'no' },
    fields: { org: '財團法人台灣示範兒童關懷基金會', activity: '2026 偏鄉孩童課後陪伴計畫', permit: '衛部救字第1151369999號', start: toISODate(new Date(y, 0, 1)), end: toISODate(new Date(y, 11, 31)), phone: '(02)2345-6789', address: '臺北市中正區示範路1號', boxno: 'A-0123', seal: '115.11.01 No.004512' },
    visual_flags: [],
  };
  return {
    answers: { personal: 'yes', receipt: 'no', sealok: 'no', badge: 'no', letter: 'na', pressure: 'yes' },
    fields: { org: '愛心流浪動物救援', activity: '', permit: '核准中', start: '', end: toISODate(new Date(y - 1, 5, 30)), phone: '0912-345-678', address: '', boxno: '', seal: '' },
    visual_flags: ['許可文號為手寫'],
  };
}
