const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
for (const id of ['usd-coin', 'tether', 'paypal-usd', 'euro-coin']) {
  const d = await (await fetch(`https://pro-api.coingecko.com/api/v3/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`, { headers: H })).json();
  console.log(id, d.platforms?.solana);
}
