// ЄДИНИЙ КОНФІГУРАЦІЙНИЙ ФАЙЛ ЗВ'ЯЗКУ З 1C (BAF/BAS)

export const BAS_CONFIG = {
  SERVER_IP: '100.88.188.121',
  PUBLICATION_NAME: 'SmallCompany',
  SERVICE_ROOT: 'dunes_api',
  AUTH_USER: 'Office1',
  AUTH_PASS: '1',
  PROXY_PREFIX: '/dunes-api',
};

export const BAS_BASE_URL = `${BAS_CONFIG.PROXY_PREFIX}/v1`;
export const BAS_DIRECT_URL = `http://${BAS_CONFIG.SERVER_IP}/${BAS_CONFIG.PUBLICATION_NAME}/hs/${BAS_CONFIG.SERVICE_ROOT}/v1`;
export const BAS_AUTH_HEADER = 'Basic ' + btoa(`${BAS_CONFIG.AUTH_USER}:${BAS_CONFIG.AUTH_PASS}`);