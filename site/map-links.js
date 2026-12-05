export const mapNames = new Map([
  ['amap','Amap'], ['baidu-map','Baidu Maps'], ['tencent-map','Tencent Maps'], ['apple-map','Apple Maps']
]);

export function mobileMapPlatform(telegramPlatform) {
  if (telegramPlatform === 'ios') return 'ios';
  if (telegramPlatform === 'android' || telegramPlatform === 'android_x') return 'android';
  if (/Android/i.test(navigator.userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  return '';
}

// Native URI parsers do not all decode a plus sign as a space.
function withMapParams(base, params) {
  return base + '?' + new URLSearchParams(params).toString().replaceAll('+','%20');
}

export function mapUrls(provider, venue, platform) {
  const destination = /\bshanghai\b/i.test(venue) ? venue : venue + ', Shanghai';
  switch (provider) {
    case 'amap': {
      const ios = platform === 'ios';
      return {
        app: withMapParams(ios ? 'iosamap://poi' : 'androidamap://poi', {
          sourceApplication:'MedvedPandaAfisha', [ios ? 'name' : 'keywords']:destination, dev:'0'
        }),
        web: withMapParams('https://uri.amap.com/search', {keyword:venue,city:'310000',callnative:'1'})
      };
    }
    case 'baidu-map':
      return {
        app: withMapParams('baidumap://map/place/search', {query:venue,region:'上海',src:platform+'.MedvedPanda.Afisha'}),
        web: withMapParams('https://api.map.baidu.com/place/search', {query:venue,region:'上海',output:'html',src:'webapp.MedvedPanda.Afisha'})
      };
    case 'tencent-map':
      return {
        app: withMapParams('qqmap://map/search', {keyword:venue,region:'上海'}),
        web: withMapParams('https://apis.map.qq.com/uri/v1/search', {keyword:venue,region:'上海',referer:'MedvedPandaAfisha'})
      };
    case 'apple-map': {
      // Unified Maps URLs use the current location when source is omitted.
      const version = navigator.userAgent.match(/\bCPU (?:iPhone )?OS (\d+)_(\d+)/);
      if (version && (+version[1] < 18 || (+version[1] === 18 && +version[2] < 4))) {
        return {web:withMapParams('https://maps.apple.com/', {daddr:destination})};
      }
      return {web:withMapParams('https://maps.apple.com/directions', {destination})};
    }
  }
}
