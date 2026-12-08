# WHALEDESK X — Smart Money & XTB Execution Copilot

Terminal în dark mode care urmărește cumpărările din piață ale insiderilor (SEC Form 4) pentru
**NVDA.US, AMZN.US, PLTR.US, MSFT.US, LMT.US și TSLA.US**. Calculează un **AI Accuracy Score 0–100**,
marchează semnalele **DO NOT CHASE (Late)** și generează tichete de ordin pentru **XTB** (SL −8%, TP +22%).
Proiect **Vite + React + Tailwind CSS + Lucide**, gata de publicat pe **Vercel**.

> Nimic din aplicație nu este recomandare de investiții. Aplicația nu este afiliată cu XTB S.A. sau cu Finnhub.

---

## Cum ajung datele reale fără să-ți expun cheia

```
browser ──► /api/finnhub?endpoint=quote&symbol=NVDA ──► funcția serverless (api/finnhub.js)
                                                         └─ adaugă FINNHUB_API_KEY ──► finnhub.io
```

- Cheia Finnhub stă **doar pe server**, în variabila de mediu `FINNHUB_API_KEY`. Nu e în cod, nu e în
  bundle-ul JavaScript și nu pleacă niciodată spre browser.
- Funcția `api/finnhub.js` acceptă **doar** cele două endpoint-uri folosite de aplicație
  (`/quote` și `/stock/insider-transactions`), **doar** cele șase simboluri și date `YYYY-MM-DD` valide.
  Așa nimeni nu-ți poate folosi cheia pentru alte cereri.
- Răspunsurile bune stau scurt în CDN-ul Vercel: cotațiile 10 s, tranzacțiile Form 4 15 minute.
  Astfel mai mulți vizitatori consumă aceleași cereri din limita gratuită Finnhub de 60 pe minut.
- Dacă Finnhub răspunde cu limită atinsă (429), aplicația afișează **ultimele date salvate** în browser și
  reia automat, fără eroare.
- Opțional, oricine poate pune în **Setări** o cheie personală. Atunci browserul cere direct de la
  finnhub.io cu acea cheie, care rămâne doar în `localStorage`. Cu câmpul gol se folosește cheia de pe server.

---

## Pornire locală

Ai nevoie de **Node.js 22.12 sau mai nou** (merge și 20.19+). Pe Vercel alege Node.js 22.x, 24.x sau 26.x în **Project → Settings → Build and Deployment**: versiunea implicită e bună.

```bash
npm install
```

```bash
cp .env.example .env.local
```

Deschide `.env.local` și completează cheia:

```
FINNHUB_API_KEY=cheia_ta_din_dashboard
```

```bash
npm run dev
```

Aplicația pornește la http://localhost:5173. Serverul de dezvoltare servește și `/api/finnhub`,
cu același cod ca pe Vercel, folosind cheia din `.env.local`.

Alte comenzi:

| Comandă | Ce face |
|---|---|
| `npm run build` | construiește site-ul în `dist/` |
| `npm run preview` | servește build-ul din `dist/`, tot cu `/api/finnhub` |
| `npm test` | testele pentru funcția serverless și pentru motorul de scor (fără rețea) |

---

## Publicare pe Vercel

### Varianta 1: din GitHub (recomandat)

1. Dezarhivează proiectul și urcă-l într-un repository GitHub nou:

   ```bash
   git init
   ```

   ```bash
   git add .
   ```

   ```bash
   git commit -m "WHALEDESK X"
   ```

   Apoi creează repository-ul pe GitHub și urmează pașii afișați acolo (`git remote add origin …`, `git push -u origin main`).
   `.gitignore` exclude deja `node_modules/`, `dist/` și fișierele `.env*.local`.

2. În [vercel.com/new](https://vercel.com/new) alege **Import** pe repository. Vercel recunoaște singur
   proiectul Vite (build `npm run build`, ieșire `dist`), iar setările sunt fixate și în `vercel.json`.

3. Înainte de **Deploy**, deschide **Environment Variables** și adaugă:

   | Name | Value |
   |---|---|
   | `FINNHUB_API_KEY` | cheia ta din [finnhub.io/dashboard](https://finnhub.io/dashboard) |

4. Apasă **Deploy**. La fiecare `git push` urmează automat un deploy nou.

### Varianta 2: din terminal, cu Vercel CLI

```bash
npm install -g vercel
```

```bash
vercel
```

```bash
vercel env add FINNHUB_API_KEY production
```

```bash
vercel --prod
```

`.vercelignore` împiedică urcarea fișierelor `.env.local`, `node_modules/` și `dist/`.

### Dacă schimbi cheia

Variabilele de mediu se aplică doar deploy-urilor noi. După ce modifici `FINNHUB_API_KEY` în
**Project → Settings → Environment Variables**, fă un **Redeploy** din tab-ul **Deployments**.

> **Nu** redenumi variabila în `VITE_FINNHUB_API_KEY`: Vite pune variabilele `VITE_*` direct în codul
> trimis browserului, deci cheia ar deveni publică.

---

## Ce înseamnă mesajele din aplicație

| Mesaj | Cauză | Ce faci |
|---|---|---|
| **Cheia Finnhub lipsește pe server** | `FINNHUB_API_KEY` nu e setată pe Vercel | o adaugi și faci Redeploy, sau pui o cheie personală în Setări |
| **Cheia Finnhub de pe server e respinsă (401)** | Finnhub nu recunoaște cheia | verifici în dashboard că ai copiat **API key**, nu „Webhook secret”, și că e confirmat e-mailul contului |
| **Limită API atinsă · date salvate** | peste 60 de cereri pe minut la Finnhub | nimic: aplicația afișează datele salvate și reia singură |
| **Fără conexiune la Finnhub** | rețea sau Finnhub indisponibil | nimic: reîncercările se fac automat (15 s, 30 s, 60 s… cel mult 5 min) |

În **Setări → Testează**, cu câmpul gol, verifici cheia de pe server. Cu o cheie scrisă, o verifici pe aceea.

---

## Cum se calculează scorul

| Componentă | Puncte | Regulă |
|---|---|---|
| Win rate-ul insiderului | 45 | liniar între 35% și 85%; estimat din celelalte tranzacții P/S ale aceleiași persoane pe simbol (din alte depuneri), comparate cu prețul de azi, cu prior Beta(2,2) |
| Prospețimea depunerii | 30 | se înjumătățește la 7 zile |
| Prețul față de insider | 25 | maxim la sau sub prețul plătit de insider (VWAP), 0 la +15% |

**DO NOT CHASE (Late)**: depunerea are peste 14 zile calendaristice (la New York) **sau** prețul e cu peste 15%
peste prețul plătit de insider.

Doar codurile Form 4 **P** (cumpărare din piață) și **S** (vânzare din piață) contează. Granturile, exercițiile
de opțiuni, reținerile fiscale, cadourile și derivatele sunt ignorate. Duplicatele din Form 4/A sunt eliminate,
iar data de referință rămâne cea a depunerii originale.

## Limite cunoscute

- Planul gratuit Finnhub dă cel mult **100 de tranzacții** pe cerere. Pentru simbolurile cu multe tranzacții,
  istoricul poate fi incomplet. Ziua cea mai veche din pagină, posibil tăiată, nu intră în calcule.
- Datele reale sunt doar **SEC Form 4**. Alertele 13F și Congres din butonul „Simulează Alertă Nouă” sunt
  **simulate** și apar marcate SIMULARE, inclusiv în tichet.
- Win rate-ul folosește **prețul de azi** ca reper, pentru că planul gratuit nu include prețuri istorice.
- Cursul EUR/USD se introduce manual în Setări.

---

## Structura proiectului

```
├── api/
│   └── finnhub.js          funcția serverless Vercel: proxy cu cheia de pe server
├── public/
│   └── favicon.svg
├── src/
│   ├── main.jsx            punctul de intrare React
│   ├── index.css           directivele Tailwind
│   └── WhaleDeskX.jsx      aplicația: date Finnhub, scor, filtre, radar, tichete XTB
├── tests/
│   ├── proxy.test.mjs      testele funcției serverless (Finnhub simulat local)
│   └── unit.test.mjs       testele motorului de scor și ale clientului Finnhub
├── index.html
├── vite.config.js          React + /api/finnhub în dev și preview
├── tailwind.config.js
├── postcss.config.js
├── vercel.json             build, antete de securitate (CSP) și cache
├── .env.example            modelul pentru .env.local
├── .gitignore
└── .vercelignore
```
