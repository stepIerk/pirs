# Настройка нового проекта «pirs» с нуля (отдельный репозиторий + отдельный Firebase-проект)

Идея разделения: старый репозиторий и старый Firebase-проект (`oneoneeight-4c24d`)
продолжают обслуживать живую группу 118 и не трогаются. Новая система живёт в этом
репозитории на новом Firebase-проекте. Бакет Yandex Object Storage — **тот же**
(файлы не переезжают), но функция-пресайнер создаётся **вторая**, потому что токены
нового Firebase-проекта старая функция не понимает.

```
СТАРЫЙ (не трогаем)                    НОВЫЙ (этот репозиторий)
repo stepIerk/oneoneeight              repo <user>/pirs
project oneoneeight-4c24d              project <new-project-id>
  └─ старая Yandex-функция + GW          └─ новая Yandex-функция + GW (свои env)
        └────────── общий бакет Yandex Object Storage ──────────┘
```

Промежуток времени между включением нового и выключением старого вы выбираете сами:
старый сайт остаётся рабочим фолбэком, пока новая группа 118 не приживётся.

---

## Часть 1. Репозиторий на GitHub (5 минут)

1. GitHub → New repository → имя **`pirs`**, Public (для GitHub Pages бесплатно) или Private (Pages тогда недоступен — для публичного запуска нужен Public).
2. Локально в папке этого репозитория:

   ```bash
   git remote add origin https://github.com/<user>/pirs.git
   git push -u origin main
   ```

   (если создавали через `gh`: `gh repo create pirs --public --source=. --push`).
3. Settings → Pages → Source: **GitHub Actions**.

С этого момента деплой — push в `main` этого репозитория (workflow уже настроен,
собирает секреты из списка в Части 5).

## Часть 2. Новый Firebase-проект (тот же Google-аккаунт!)

Отдельный Google-аккаунт не нужен и вреден (второй `firebase login`, путаница ключей).
Достаточно отдельного **проекта** под тем же аккаунтом.

1. https://console.firebase.google.com → **Add project** → имя `pirs` →
   **не включать Google Analytics** (не нужно) → Create project.
   Запомните присвоенный **Project ID** (может быть вида `pirs-a1b2c3`) — он понадобится везде.
2. **База данных**: слева Build → Firestore Database → Create database →
   Start in **production mode** → Location: **europe-west3** (Франкфурт; если в списке нет — europe-west2).
   Регион выбирается один раз и неизменяемо. (Хранилище файлов при этом не используется — файлы в Yandex.)
3. **Авторизация**: Build → Authentication → Get started → Sign-in method →
   включить **Email/Password** (Email link — выкл).
4. Там же, Authentication → Settings → **Authorized domains** → Add domain:
   `<ваш-github-юзернейм>.github.io` (иначе вход с GitHub Pages будет отклоняться;
   `localhost` уже есть по умолчанию).
5. Authentication → Templates: убедиться, что письмо **Email verification** включено.
6. **Правила**: локально в корне этого репозитория

   ```bash
   firebase login            # тот же Google-аккаунт, что и у старого проекта
   firebase deploy --only firestore:rules --project <новый-project-id>
   ```

   (в `.firebaserc` стоит заглушка `REPLACE_WITH_NEW_FIREBASE_PROJECT_ID` — либо поправьте файл, либо всегда давайте `--project`).
   Перед деплоем полезно прогнать тесты: `npm --prefix tests install && npm --prefix tests run test:rules`
   (нужен Java 11+: `JAVA_HOME=/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home`).
7. **Web-приложение и конфиг**: Project settings (шестерёнка) → General → Your apps →
   `<...>` (Web) → имя `pirs` → Register app (Firebase Hosting не нужен).
   На шаге «SDK setup» скопировать значения — они понадобятся в Части 4:

   | Поле конфига | Переменная окружения |
   |---|---|
   | `apiKey` | `VITE_FIREBASE_API_KEY` |
   | `authDomain` | `VITE_FIREBASE_AUTH_DOMAIN` |
   | `projectId` | `VITE_FIREBASE_PROJECT_ID` |
   | `storageBucket` | `VITE_FIREBASE_STORAGE_BUCKET` |
   | `messagingSenderId` | `VITE_FIREBASE_MESSAGING_SENDER_ID` |
   | `appId` | `VITE_FIREBASE_APP_ID` |

8. **Push (VAPID)**: Project settings → вкладка **Cloud Messaging** →
   Web configuration → Web Push certificates → **Generate key pair**.
   Публичный ключ → переменная `VITE_FIREBASE_VAPID_KEY` (Часть 4/5).
   (Серверная отправка push настраивается в Части 7.)

> Все `VITE_FIREBASE_*` — **публичные** значения (web apiKey не секрет, он виден в каждом запросе).
> Секретны только: пароль админа (только env вашей сессии), ключи Yandex S3 и SA JSON — они живут
> только в env Yandex-функций, никогда в git.

## Часть 3. Вторая Yandex-функция-пресайнер (в тот же бакет)

1. **Ключи S3**: Yandex Cloud → IAM → Service accounts → Create service account
   `pirs-presigner`, дать доступ к папке с бакетом (роль уровня `storage.editor` на папку — для пилота ок).
   Затем Object Storage → бакет → Access keys → Create new key (Static access key)
   для этого SA. Пару `access key id / secret access key` сохранить — это
   `YA_ACCESS_KEY_ID` / `YA_SECRET_ACCESS_KEY` новой функции.
   (Временно можно переиспользовать старые ключи — потом перевыпустить.)
2. **CORS бакета**: добавить новый origin. В консоли бакета:
   `https://<ваш-github-юзернейм>.github.io` и `http://localhost:5173`
   (методы PUT, DELETE, GET, HEAD; заголовки `*`).
   Или поправьте список в `scripts/set-bucket-cors.js` и запустите его со старыми ключами.
3. **Сама функция**: Cloud Functions → Create function:
   - Runtime: `nodejs20` (или новее), точка входа `handler`;
   - код: zip из `functions/presigner/` — сначала выполните там `npm install`,
     затем `zip -r presigner.zip index.js package.json node_modules`;
   - **env функции** (вкладка Variables):

     | Переменная | Значение |
     |---|---|
     | `YA_ACCESS_KEY_ID` | новый ключ из п.1 |
     | `YA_SECRET_ACCESS_KEY` | новый секрет |
     | `YA_BUCKET` | имя **существующего** бакета |
     | `FIREBASE_API_KEY` | web apiKey **нового** проекта (гл.2.7) |
     | `FIREBASE_PROJECT_ID` | **новый** Project ID |
     | `APP_BASE_URL` | `https://<user>.github.io/pirs/` |
     | `FCM_SERVICE_ACCOUNT_JSON` | позже, Часть 7 (можно не сразу) |

   - Сервисный аккаунт функции: создать/выбрать SA с ролью `serverless.functions.invoker`
     (как у старой функции).
4. **API Gateway**: Create → вставить `functions/presigner/apigw-spec.yaml`,
   **заменив** `function_id` и `service_account_id` на новые (в файле сейчас от старой функции!).
   Полученный домен вида `https://d5d....apigw.yandexcloud.net` → это `VITE_PRESIGNER_URL`.

## Часть 4. Локальный запуск

```bash
cp client/.env.example client/.env.local   # и заполнить по Частям 2–3
npm --prefix client install
npm --prefix client run dev
# открыть http://localhost:5173/pirs/
```

Первый аккаунт: «Регистрация» (имя+фамилия) → подтвердить email → «Создать группу»:
МГУ → факультет «ВМК» → бакалавриат, 1 курс → группа `118`.
Этот аккаунт — админ группы 118 в новом проекте. Инвайт-ссылку пока не раздавать.

## Часть 5. Секреты GitHub и деплой

Settings → Secrets and variables → Actions → добавить **все**:

`VITE_PRESIGNER_URL`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
`VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`,
`VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_VAPID_KEY`.

Затем push в `main` этого репозитория (или Actions → Run workflow) —
сайт появится на `https://<user>.github.io/pirs/`.

## Часть 6. Перенос данных 118 (копия, старый проект не меняется)

1. В **старом** репозитории (ветка с экспорскриптом, т.е. текущий `pirs` в vmktable):

   ```bash
   export ADMIN_EMAIL='<старый админ email>' ADMIN_PASSWORD='***'
   node client/scripts/export-backup.mjs   # -> ../backups/backup-<дата>/
   unset ADMIN_PASSWORD
   ```

2. В **новом** репозитории сначала сухой прогон (ничего не пишет):

   ```bash
   node client/scripts/import-backup.mjs /path/to/vmktable/backups/backup-<дата>
   ```

   Сверьте счётчики с консолью старого проекта.
3. Настоящий импорт (админ группы из Части 4, уже в новом проекте):

   ```bash
   export ADMIN_EMAIL='<новый админ email>' ADMIN_PASSWORD='***'
   node client/scripts/import-backup.mjs /path/to/vmktable/backups/backup-<дата> --apply
   unset ADMIN_PASSWORD
   ```

   Импорт пишет копии в `groups/mgu-vmk-118/...` с теми же ID; файлы в Yandex
   не двигаются (в документах остаются старые `url`/`storagePath`). Список
   студентов из бэкапа попадёт в roster группы.
4. Проверка в интерфейсе: расписание, ДЗ, «Материалы», открыть 2–3 старых файла,
   «Отметки» с историей. Затем: Админка → «Группа» → роли участникам,
   создать инвайт-ссылку и разослать группе.

## Часть 7. Push-рассылка (после всего остального, опционально)

1. Google Cloud Console (новый проект) → IAM → Service accounts →
   Create `pirs-fcm`. Для пилота проще роль **Editor** в этом проекте
   (потом урезать до `firebasemessaging.messages.create` + чтения Firestore).
2. Keys → Add key → JSON → скачать. В env новой Yandex-функции:
   `FCM_SERVICE_ACCOUNT_JSON` = **весь JSON одной строкой**.
   Файл ключа в git не класть, в чат не присылать.
3. Переразвернуть функцию (новая версия с env). Проверка: Профиль →
   Уведомления → «Включить» push (Android Chrome или установленная PWA на iOS),
   затем вторым аккаунтом добавить ДЗ — должен прийти push, а лента — в любом случае.

## Часть 8. Переезд и выключение старого (когда новое приживётся)

1. Пользуйтесь неделю-две только новым адресом; старый сайт держите живым как фолбэк.
2. Когда уверены: на старом сайте страница-редирект на новый URL (push в старом репозитории),
   старую Yandex-функцию и старый Firebase-проект можно заморозить/удалить не сразу,
   а после ещё одного полного бэкапа (Часть 6, шаг 1 — скрипт работает без Blaze).
3. Откат на любом этапе до этого шага: просто продолжаете пользоваться старым адресом;
   новый проект можно снести целиком, данные 118 от этого не страдают.

## Проблемы и лечение

- **«Firebase не настроен» на сайте** — не заполнены `VITE_FIREBASE_*` в сборке
  (локально `.env.local`, на GitHub — все секреты Части 5; после смены секретов нужен новый деплой).
- **`auth/operation-not-allowed` / unauthorized domain** — не включён Email/Password
  или домен не в Authorized domains (Часть 2.3–2.4).
- **403 при загрузке файла** — пресайнер проверяет членство в *новом* проекте:
  загружающий должен быть участником группы именно там; env функции (Часть 3.3) указывают на новый проект.
- **PERMISSION_DENIED при импорте** — импортер не админ группы в новом проекте
  (Часть 4 пропущена) или правила не задеплоены (Часть 2.6).
- **Push не приходит, а лента есть** — не задан `FCM_SERVICE_ACCOUNT_JSON` (Часть 7)
  или браузер без разрешения; на iOS push только у установленной PWA (16.4+).
- **Старый кэш PWA** — поднимите `CACHE_NAME` в `client/public/sw.js`.
