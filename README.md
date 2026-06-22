# Strava TCX Backend

Backend REST API que recibe entrenamientos en formato JSON de Huawei, genera archivos TCX multi-vuelta compatibles con Strava, y los sube automáticamente con control de tasa y reintento.

## Stack Tecnológico

| Componente | Tecnología |
|------------|------------|
| Runtime | Node.js (ES Modules) |
| Framework | Express 4.x |
| Base de datos | SQLite (better-sqlite3) |
| Autenticación API | JWT (jsonwebtoken) |
| Autenticación Strava | OAuth 2.0 |
| HTTP Client | Axios |
| Tests | Node.js test runner |

## Estructura de Carpetas

```
strava-tcx-backend/
├── package.json
├── .env.example
├── src/
│   ├── index.js              # Entry point - Express app
│   ├── config.js             # Configuración de entorno
│   ├── db.js                 # SQLite + esquema de tablas
│   ├── middleware/
│   │   └── auth.js           # Verificación JWT
│   ├── routes/
│   │   ├── auth.js           # OAuth Strava
│   │   └── workouts.js       # CRUD de entrenamientos
│   ├── services/
│   │   ├── strava.js         # OAuth2 + Upload API
│   │   ├── tcx.js            # Generación de archivos TCX
│   │   └── queue.js          # Cola de uploads + rate limiter
│   └── utils/
│       └── normalize.js      # Normalización JSON Huawei
├── data/                     # SQLite database (auto-creado)
└── tests/
    ├── normalize.test.js
    ├── tcx.test.js
    └── queue.test.js
```

## Instalación

### Requisitos previos

- Node.js >= 18.0.0
- npm >= 9.0.0

### Pasos

```bash
# Clonar el repositorio
git clone <tu-repositorio>
cd strava-tcx-backend

# Instalar dependencias
npm install

# Configurar variables de entorno
cp .env.example .env
# Editar .env con tus credenciales (ver sección siguiente)

# Ejecutar tests
npm test

# Iniciar servidor
npm start
```

### Desarrollo

```bash
# Iniciar con auto-reload
npm run dev
```

## Variables de Entorno

Copia `.env.example` a `.env` y configura:

```env
# Puerto del servidor
PORT=3000

# Secreto para firmar JWT (cambiar en producción)
JWT_SECRET=tu-secreto-seguro-aqui

# Credenciales de Strava (ver sección siguiente)
STRAVA_CLIENT_ID=tu-client-id
STRAVA_CLIENT_SECRET=tu-client-secret
STRAVA_REDIRECT_URI=http://localhost:3000/api/auth/strava/callback

# Ruta de la base de datos SQLite
DATABASE_PATH=./data/app.db
```

## Obtener Credenciales de Strava

1. Ir a [Strava Developers](https://www.strava.com/settings/api)
2. Crear una cuenta de desarrollador si no tienes una
3. Crear una nueva aplicación
4. Configurar:
   - **Application Name**: Tu nombre de app
   - **Category**: Any
   - **Club**: (opcional)
   - **Website**: `http://localhost:3000`
   - **Authorization Callback Domain**: `localhost`
5. Copiar el **Client ID** y **Client Secret** a tu `.env`

> **Nota:** En producción, actualiza `STRAVA_REDIRECT_URI` con tu dominio real.

## Endpoints

### Health Check

```
GET /health
```

**Response:**
```json
{
  "status": "ok"
}
```

---

### Autenticación

#### Iniciar OAuth con Strava

```
GET /api/auth/strava
```

Redirige al usuario a Strava para autorizar la aplicación. Después del authorize, Strava redirige a `/api/auth/strava/callback`.

#### Callback de Strava

```
GET /api/auth/strava/callback?code=<authorization_code>
```

**Response:**
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "athlete": {
    "id": 1,
    "username": "usuario_strava"
  }
}
```

El `token` JWT se usa en todos los endpoints protegidos.

---

### Entrenamientos

Todos los endpoints de entrenamientos requieren header `Authorization: Bearer <jwt_token>`.

#### Crear entrenamiento

```
POST /api/workouts
Content-Type: application/json
Authorization: Bearer <token>
```

**Request Body:**
```json
{
  "huaweiJson": {
    "sportType": "Running",
    "startTime": "2024-01-15T10:00:00Z",
    "duration": 3600,
    "laps": [
      {
        "startTime": "2024-01-15T10:00:00Z",
        "duration": 1800,
        "distance": 5000,
        "calories": 200,
        "heartRateSamples": [
          { "timeOffset": 0, "value": 120 },
          { "timeOffset": 60, "value": 135 }
        ],
        "avgHeartRate": 125,
        "maxHeartRate": 145
      }
    ]
  }
}
```

**Response (201 Created):**
```json
{
  "id": "a1b2c3d4-...",
  "status": "pending",
  "message": "Workout created. POST /api/workouts/:id/upload to upload to Strava."
}
```

#### Verificar estado del entrenamiento

```
GET /api/workouts/:id
Authorization: Bearer <token>
```

**Response:**
```json
{
  "id": "a1b2c3d4-...",
  "status": "pending",
  "strava_activity_id": null,
  "error_message": null,
  "created_at": "2024-01-15T10:00:00"
}
```

#### Descargar TCX generado

```
GET /api/workouts/:id/tcx
Authorization: Bearer <token>
```

**Response:** Archivo TCX (Content-Type: `application/vnd.garmin.tcx+xml`)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Activities>
    <Activity Sport="running">
      <Id>2024-01-15T10:00:00</Id>
      <Lap StartTime="2024-01-15T10:00:00">
        <TotalTimeSeconds>1800</TotalTimeSeconds>
        <DistanceMeters>5000</DistanceMeters>
        <Calories>200</Calories>
        <Track>
          <Trackpoint>
            <Time>2024-01-15T10:00:00</Time>
            <HeartRateBpm><Value>120</Value></HeartRateBpm>
          </Trackpoint>
        </Track>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>
```

#### Subir a Strava

```
POST /api/workouts/:id/upload
Authorization: Bearer <token>
```

**Response (202 Accepted):**
```json
{
  "workoutId": "a1b2c3d4-...",
  "status": "queued",
  "message": "Upload queued. Poll GET /api/workouts/:id/status for status."
}
```

#### Verificar estado del upload

```
GET /api/workouts/:id/status
Authorization: Bearer <token>
```

**Response:**
```json
{
  "workoutId": "a1b2c3d4-...",
  "workoutStatus": "uploaded",
  "stravaActivityId": 123456789,
  "error": null,
  "queueStatus": "completed",
  "attempts": 1
}
```

**Posibles estados de `workoutStatus`:**
- `pending` - TCX generado, esperando upload
- `uploaded` - Subido exitosamente a Strava
- `failed` - Error en el upload (ver `error`)

**Posibles estados de `queueStatus`:**
- `queued` - En cola de espera
- `processing` - Subiendo a Strava
- `completed` - Upload completado
- `failed` - Upload fallido

---

## Flujo de Uso Completo

```
1. GET  /api/auth/strava           → Autorizar app con Strava
2. GET  /api/auth/strava/callback  → Recibir JWT
3. POST /api/workouts              → Crear workout con JSON Huawei
4. POST /api/workouts/:id/upload   → Encolar upload a Strava
5. GET  /api/workouts/:id/status   → Verificar estado del upload
```

## Rate Limiting

El servidor controla automáticamente el límite de Strava (100 uploads por 15 minutos):

- Si se alcanza el límite, los uploads se encolan y se procesan cuando haya disponibilidad
- En caso de error 429 (Too Many Requests), se reintenta automáticamente hasta 5 veces
- Intervalo mínimo entre reintentos: 60 segundos

## Tests

```bash
# Ejecutar todos los tests
npm test

# Ejecutar un test específico
node --test tests/normalize.test.js
```

**Cobertura:**
- `normalize.test.js` - Normalización de JSON Huawei
- `tcx.test.js` - Generación de archivos TCX
- `queue.test.js` - Cola de uploads y rate limiting

## Licencia

MIT License

Copyright (c) 2024

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
