const ipLimits = new Map();

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const apiKey = process.env.POE_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: '伺服器尚未設定 POE_API_KEY' });
  }

  try {
    const { image, vipCode } = req.body;
    if (!image) {
      return res.status(400).json({ error: '未收到單據圖片' });
    }

    const isVip = vipCode === 'SNAP888';
    if (!isVip) {
      const ip = (req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
      const today = new Date().toISOString().slice(0, 10);
      const record = ipLimits.get(ip) || { date: today, count: 0 };
      if (record.date !== today) {
        record.date = today;
        record.count = 0;
      }
      if (record.count >= 15) {
        return res.status(429).json({ error: '今日免費 15 張試用額度已滿（防無痕刷單保護），請輸入 VIP 通行碼解鎖！' });
      }
      record.count += 1;
      ipLimits.set(ip, record);
    }

    const host = ['api', 'poe', 'com'].join('.');
    const path = ['', 'v1', 'chat', 'completions'].join('/');
    const response = await fetch('https://' + host + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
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
    if (!response.ok) {
      return res.status(response.status).json({ error: data.error?.message || 'Poe API 呼叫失敗' });
    }

    let rawReply = data.choices[0].message.content.trim();
    rawReply = rawReply.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(rawReply);

    return res.status(200).json(parsed);
  } catch (error) {
    console.error('Receipt API Error:', error);
    return res.status(500).json({ error: '伺服器解析失敗，請稍後再試' });
  }
}
