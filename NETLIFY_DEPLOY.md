# Zoya Voice Assistant — Netlify Free Hosting Guide

यह प्रोजेक्ट **Netlify** पर सीधे होस्ट होने के लिए तैयार है।

## 1. सबसे आसान तरीका (Git / Netlify Build — Recommended)

1. इस प्रोजेक्ट की ZIP फाइल डाउनलोड करके unzip करें और GitHub पर एक repository में upload करें।
2. [Netlify](https://app.netlify.com) पर **Add new site → Import an existing project** चुनें।
3. `netlify.toml` पहले से सेट है — Netlify अपने आप ये सेटिंग ले लेगा:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
   - **Functions directory:** `netlify/functions`
4. Netlify में **Site configuration → Environment variables** खोलें और जोड़ें:
   - **Key:** `GEMINI_API_KEY`
   - **Value:** आपकी Gemini API Key
5. **Deploy site** पर क्लिक करें!

## 2. लोकल कंप्यूटर से Netlify CLI द्वारा डिप्लॉय

```bash
npm install
npm install -g netlify-cli
netlify login
netlify init
netlify env:set GEMINI_API_KEY "YOUR_GEMINI_API_KEY"
netlify deploy --prod
```

## नोट (ज़रूरी जानकारी)
- **चैट (Streaming), टेक्स्ट-टू-स्पीच (`Kore` वॉइस) और सभी कमांड** Netlify Functions (`/api/gemini/*`) पर पूरी तरह काम करते हैं।
- **Netlify Free Plan पर Live WebSocket (`/api/live`) नहीं चलता**, इसलिए Netlify पर माइक दबाने पर ऐप अपने आप ब्राउज़र के **Speech Recognition** (`hi-IN`) से आपकी आवाज़ सुनकर ज़ोया को भेज देता है और ज़ोया अपनी असली `Kore` वॉइस में जवाब बोलती है।
- **AI Studio Preview / Node Server** पर रियल-टाइम Gemini Live API (`/api/live`) पहले की तरह ही काम करता रहेगा।
