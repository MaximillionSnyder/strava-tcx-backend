import axios from 'axios';
import config from '../config.js';

export async function exchangeCode(code) {
  const response = await axios.post(config.strava.tokenUrl, {
    client_id: config.strava.clientId,
    client_secret: config.strava.clientSecret,
    code,
    grant_type: 'authorization_code'
  });
  return response.data;
}

export async function refreshAccessToken(refreshToken) {
  const response = await axios.post(config.strava.tokenUrl, {
    client_id: config.strava.clientId,
    client_secret: config.strava.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });
  return response.data;
}

export async function uploadTCX(accessToken, tcxContent, name = 'Workout') {
  const formData = new FormData();
  formData.append('file', new Blob([tcxContent], { type: 'application/vnd.garmin.tcx+xml' }), 'workout.tcx');
  formData.append('data_type', 'tcx');
  formData.append('name', name);

  const response = await axios.post(config.strava.uploadUrl, formData, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      ...formData.getHeaders?.() || {}
    }
  });
  return response.data;
}

export async function getUploadStatus(accessToken, uploadId) {
  const response = await axios.get(`${config.strava.uploadUrl}/${uploadId}`, {
    headers: { 'Authorization': `Bearer ${accessToken}` }
  });
  return response.data;
}
