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

## Часть 3. Yandex с нуля: вторая функция в тот же аккаунт и бакет (старая не трогается)

### Что общее, а что новое — коротко

| Ресурс | Старый сайт | Новый сайт |
|---|---|---|
| Аккаунт / облако / папка Yandex Cloud | существующие | **те же самые** (селектор вверху консоли не менять) |
| Бакет Object Storage | существующий | **тот же бакет** — файлы не переезжают, URL старых файлов живые |
| Cloud Function | старая presigner-функция | **новая отдельная функция** — у неё свои env (токены проверяются по *новому* Firebase), старая не меняется |
| API Gateway | старый домен `d5d...` | **новый Gateway + новый домен** — в его спеке ровно один `function_id`, второй функции нужен свой Gateway |
| Ключи S3 (static keys) | старые | можно **те же самые значения** скопировать в env новой функции (бакет один), или выпустить новые для отдельного SA |
| SA для вызова функции из Gateway (`service_account_id`) | старый ID из спеки | **оставить старый ID как есть** (см. «Три разных сервисных аккаунта» ниже) |

Итог: вы **создаёте новые ресурсы рядом** и ничего существующего не редактируете.
Старый сайт ходит в старую функцию по старому домену, новый — в новую по новому.
zip для новой функции уже собран: `functions/presigner/presigner.zip` (~3 МБ с node_modules).

### Шаг 3.0. Ничего не трогаем у старого

Откройте консоль Yandex Cloud, вверху выберите **то же облако и папку**, где живут
старый бакет и старая функция. Старую функцию, её env, старый Gateway и бакет —
не редактируем, ключи не перевыпускаем (перевыпуск сломает старый сайт).

Запишите себе со старого окружения (только посмотреть, не менять):
- имя бакета: Object Storage → Buckets → ваш бакет (или env старой функции `YA_BUCKET`);
- старый `service_account_id` для Gateway: в `functions/presigner/apigw-spec.yaml` репозитория.

### Три разных сервисных аккаунта — не путать

В этой схеме участвуют **три разные роли**, и в разные места подставляются разные SA:

| Кто | Зачем | Куда попадает |
|---|---|---|
| SA-1, владелец ключей S3 (шаг 3.1, с `storage.editor` на бакет) | его static keys подписывают запросы к Object Storage | **только** в env функции (`YA_ACCESS_KEY_ID/SECRET`) |
| SA-2, вызывающий из API Gateway (`service_account_id` в спеке) | Gateway ходит ею в функцию: нужна роль `serverless.functions.invoker` | **только** в `apigw-spec.yaml` |
| SA-3, сервисный аккаунт самой функции (выбор при создании функции) | идентичность, с которой код мог бы ходить в Yandex по IAM | никуда в нашем коде не используется: доступ к бакету идёт по ключам env, а не по этому SA |

Отсюда главное правило: **SA-1 (storage) в `service_account_id` не ставится** —
у него нет права вызова функции, и Gateway получит 403. В спеке остаётся SA-2.

### Шаг 3.1. Сервисный аккаунт и ключи S3 для новой функции (SA-1)

Вариант А (проще, ключи те же): в env новой функции вписать те же
`YA_ACCESS_KEY_ID`/`YA_SECRET_ACCESS_KEY`, что у старой функции
(значения видны в её переменных). Работает сразу, но доступы не разделены.

Вариант Б (чище, рекомендуется): отдельный SA и новые ключи.

1. IAM → Service accounts → **Create service account**: имя `pirs-presigner`, папка та же. Create.
2. Дать этому SA доступ к бакету: Object Storage → Buckets → ваш бакет → вкладка
   с доступом (Access) → добавить субъект `pirs-presigner` с ролью **`storage.editor`**
   (чтение/запись/удаление объектов; для пилота допустимо также на уровне папки).
3. В карточке SA `pirs-presigner` → **Static access keys → Create new key**.
   Сохранить пару (секрет показывается **один раз**): это будущие
   `YA_ACCESS_KEY_ID` / `YA_SECRET_ACCESS_KEY`. Сохраните в менеджере паролей, не в git/чат.

### Шаг 3.2. Создать новую функцию

1. Cloud Functions → **Create function**: имя `pirs-presigner`, та же папка.
2. Runtime: **nodejs20** (если нет — nodejs18, код на нём работает). Entry point: `handler`.
3. Код: загрузить zip `functions/presigner/presigner.zip` из этого репозитория.
4. Memory: **512 MB**, Timeout: **30 s** (запас для push-рассылки action `notify`).
5. Service account функции (SA-3): любой из уже созданных (например `pirs-presigner`) —
   код его не использует, доступ к бакету идёт только по ключам из env.
6. Вкладка **Variables** (env) — добавить:

   | Переменная | Значение |
   |---|---|
   | `YA_ACCESS_KEY_ID` | ключ из шага 3.1 (или тот же, что у старой функции) |
   | `YA_SECRET_ACCESS_KEY` | секрет из шага 3.1 |
   | `YA_BUCKET` | имя **существующего** бакета (шаг 3.0) |
   | `FIREBASE_API_KEY` | web apiKey **нового** Firebase-проекта (Часть 2) |
   | `FIREBASE_PROJECT_ID` | Project ID **нового** проекта |
   | `APP_BASE_URL` | `https://<ваш-github-юзер>.github.io/pirs/#` — **обязательно с `#` в конце**: ссылки в push вида `/g/...` приклеиваются к этому значению, у нас HashRouter |
   | `FCM_SERVICE_ACCOUNT_JSON` | не заполнять на старте (Часть 7, позже) |

7. Create / Deploy новой версии функции.

### Шаг 3.3. Новый API Gateway

1. Cloud API Gateway → **Create API gateway**: имя `pirs-presigner`.
2. Спецификацию взять из `functions/presigner/apigw-spec.yaml` этого репозитория. Менять нужно **только `function_id`**; по `service_account_id` — так:
   - `function_id` → ID новой функции (виден на её странице в Cloud Functions);
   - `service_account_id` → **оставить старый ID как есть** (SA-2 из таблицы выше — тот самый,
     что уже стоит в файле). Менять его на новый storage-SA (`pirs-presigner`) **нельзя**:
     у того нет роли `serverless.functions.invoker`, и Gateway не сможет вызвать функцию (403).
     Единственное условие: у этого старого SA роль invoker должна быть выдана на **папку**
     (тогда она покрывает и новую функцию) или на обе функции. Если роль была выдана только
     на старую функцию как на ресурс — добавьте этому же SA роль `serverless.functions.invoker`
     ещё и на новую функцию (IAM → тот SA → добавить роль на ресурс новой функции), ID при этом тот же.
3. Create. После активации Gateway покажет публичный домен вида
   `https://d5d....apigw.yandexcloud.net` — это новый `VITE_PRESIGNER_URL`
   (в `.env.local` и в GitHub Secrets, Часть 5). В конце **без слэша**.

### Шаг 3.4. CORS бакета (важная мелочь)

Origin — это схема+хост **без пути**. Если новый сайт на том же GitHub-аккаунте
(`https://<тот же юзер>.github.io/pirs/`), его origin уже разрешён старой настройкой CORS —
ничего делать не надо. Если GitHub-юзер другой — добавьте его хост, **не удаляя старый**:

```bash
# ключи — те же, что у старой функции (скрипт полностью перезаписывает CORS!):
YA_BUCKET=<бакет> YA_ACCESS_KEY_ID=<...> YA_SECRET_ACCESS_KEY=<...> \
SITE_ORIGINS='https://stepierk.github.io,https://<новый-юзер>.github.io,http://localhost:5173,http://localhost:4173' \
node scripts/set-bucket-cors.js
```

Публичное чтение объектов бакета (PUBLIC) не менять — оно нужно обоим сайтам для открытия файлов по ссылкам.

### Шаг 3.5. Проверка новой функции (старая не затронута)

```bash
curl -i -X POST https://<новый-домен-gateway> \
  -H 'Content-Type: application/json' \
  -d '{"action":"put","groupId":"test","fileName":"x.pdf","contentType":"application/pdf"}'
```

Ожидаемый ответ: **401 «Требуется вход»** — это успех проверки связки
Gateway → функция → env (без токена загрузка запрещена по замыслу).
Полная проверка загрузки — уже из нового сайта участником группы (Часть 4/6).

### Частые ошибки в этом разделе

- **404 у нового Gateway** — не тот/неактивный домен, либо `VITE_PRESIGNER_URL` со слэшем в конце.
- **403 на загрузку с сайта** — пользователь не состоит в группе *нового* проекта
  (функция проверяет членство именно там), либо в env функции остался старый `FIREBASE_PROJECT_ID`.
- **400 от Object Storage при загрузке** — перепутаны ключи S3 или имя бакета (шаг 3.1/3.2).
- **Push открывается в 404** — в `APP_BASE_URL` нет `#` на конце (шаг 3.2).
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
