const trialIpUsage = new Map();
const activeProSeats = new Map();
const proTotalUsage = new Map();

function parsePureCode(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{12}$/.test(c)) return { valid: false };
  const body = c.slice(0, 8), sig = c.slice(8, 12);
  const raw = body + 'HK9988';
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) % 1679615;
  const expect = h.toString(36).toUpperCase().padStart(4, '0');
  if (sig !== expect) return { valid: false };
  const expDays = parseInt(c.slice(0, 4), 36) ^ 43210;
  const nowDays = Math.floor(Date.now() / 86400000);
  return { valid: true, expired: nowDays > expDays };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  const apiKey = process.env.POE_API_KEY;
  if (!apiKey) return res.status(500).json({ error: '伺服器尚未設定 POE_API_KEY，請到 Vercel Settings 檢查並 Redeploy' });

  try {
    const { action, promoKey, code, deviceId, vipCode, image } = req.body || {};
    const ip = (req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();

    if (action === 'check_promo') {
      if (promoKey !== 'HKPROMO2027') return res.status(403).json({ error: '無效的推廣試用連結' });
      if (trialIpUsage.has(ip)) {
        const used = trialIpUsage.get(ip);
        if (used >= 5) return res.status(403).json({ error: '此網路（IP）已使用過 5 張免費試用額度（不刷新）' });
        return res.status(200).json({ ok: true, remaining: 5 - used });
      }
      if (trialIpUsage.size >= 300) return res.status(403).json({ error: '首批 300 名免費推廣試用名額已滿' });
      trialIpUsage.set(ip, 0);
      return res.status(200).json({ ok: true, remaining: 5 });
    }

    if (action === 'login') {
      const c = String(code || '').trim().toUpperCase();
      if (!c || !deviceId) return res.status(400).json({ error: '請輸入有效 Pro 密碼' });
      if (c === 'WAT985012465') return res.status(200).json({ ok: true, vipCode: 'WAT985012465', remaining: 1500 });

      const info = parsePureCode(c);
      if (!info.valid) return res.status(403).json({ error: '❌ Pro 密碼無效，請核對後重試' });
      if (info.expired) return res.status(403).json({ error: '您的 30 天 Pro 會籍已過期失效，請聯絡續費獲取新密碼！' });

      const usedPro = proTotalUsage.get(c) || 0;
      if (usedPro >= 1500) return res.status(403).json({ error: '此 Pro 密碼的 1,500 張總額度已全部用完，請聯絡續費！' });

      activeProSeats.set(c, deviceId);
      return res.status(200).json({ ok: true, vipCode: c, remaining: 1500 - usedPro });
    }

    if (!image) return res.status(400).json({ error: '未收到單據圖片' });
    const vCode = String(vipCode || '').trim().toUpperCase();
    let proRem = 1500;

    if (vCode === 'WAT985012465') {
      // 管理員測試無限放行
    } else if (vCode) {
      const info = parsePureCode(vCode);
      if (!info.valid) return res.status(403).json({ error: 'Pro 密碼無效，請重新登入' });
      if (info.expired) return res.status(403).json({ error: '您的 30 天 Pro 會籍已過期失效，請聯絡續費！' });

      const boundDevice = activeProSeats.get(vCode);
      if (boundDevice && boundDevice !== deviceId) {
        return res.status(403).json({ error: '⚠️ 此 Pro 密碼已在另一部手機登入（僅限 1 人 1 機使用），本機已自動登出！' });
      }
      if (!boundDevice) activeProSeats.set(vCode, deviceId);

      const usedPro = proTotalUsage.get(vCode) || 0;
      if (usedPro >= 1500) return res.status(403).json({ error: '您的 Pro 30 天總額度（1,500 張）已全部用完，請聯絡續費！' });
      proTotalUsage.set(vCode, usedPro + 1);
      proRem = 1500 - (usedPro + 1);
    } else {
      if (promoKey !== 'HKPROMO2027') return res.status(403).json({ error: '🔒 未獲授權，請透過推廣試用連結進入或輸入 Pro 密碼' });
      if (!trialIpUsage.has(ip) && trialIpUsage.size >= 300) return res.status(403).json({ error: '🎉 首批 300 名免費試用名額（總額 1,500 張）已滿！' });
      const used = trialIpUsage.get(ip) || 0;
      if (used >= 5) return res.status(429).json({ error: '⚠️ 此網路（IP）的 5 張免費試用額度已全部用完（不刷新），請聯絡購買 Pro 密碼！' });
      trialIpUsage.set(ip, used + 1);
    }

    const host = ['api', 'poe', 'com'].join('.');
    const path = ['', 'v1', 'chat', 'completions'].join('/');
    const response = await fetch('https://' + host + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'GPT-4o-mini',
        messages: [
          {
            role: 'system',
            content: `你是香港中小企及網店專業會計助手，負責提取香港手寫進貨單、批發發票、順豐運費單、包材文具及日常開支熱感紙收據。
請只回傳純 JSON 物件（不要加上 \`\`\`json 標記），包含以下欄位：
- merchant: 字串（商戶或供應商名稱，若無寫明填 "一般商戶"）
- category: 字串（僅限以下 5 類之一："進貨成本"、"物流運費"、"包裝耗材"、"餐飲交際"、"交通雜費"）
- amount: 數字（港幣總金額，純數字如 385.5；若非有效收據則填 0）
- date: 字串（格式 YYYY-MM-DD，若無年份預設 2027）
- ref: 字串（單據編號或發票號碼，若無則填 "N/A"）
- item_summary: 字串（簡短列出購買物品摘要，例如 "紙箱50個+膠紙"）
- invalid: 布林值（如果圖片模糊無法辨認金額或根本不是收據單據，設為 true 並把 amount 設為 0；正常單據設為 false）`
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: '請提取這張香港開支單據／手寫發票的記帳資料，回傳純 JSON：' },
              { type: 'image_url', image_url: { url: image } }
            ]
          }
        ]
      })
    });

    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ error: data.error?.message || 'Poe API 呼叫失敗' });

    let rawReply = (data.choices?.[0]?.message?.content || '').trim();
    const jsonMatch = rawReply.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('AI 未回傳有效 JSON');
    const parsed = JSON.parse(jsonMatch[0]);
    if (vCode) parsed._proRem = proRem;
    return res.status(200).json(parsed);
  } catch (error) {
    return res.status(500).json({ error: '解析錯誤：' + (error.message || '請稍後再試') });
  }
}
