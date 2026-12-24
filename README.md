# 이웃 새 글

네이버 블로그에서 고른 서로이웃 그룹의 새 글과 내 블로그 글을 모아 보고, 글 옆에 네이버 댓글창을 여는 개인용 로컬 웹페이지입니다. 화면과 로직은 모두 HTML·JS이고, 브라우저가 직접 읽을 수 없는 네이버 주소(CORS)만 IIS가 대신 받아 줍니다.

## 설치

Windows 10/11에서 한 번만 하면 됩니다. 설치에는 관리자 권한이 필요합니다.

### 1. IIS 켜기

1. 시작 메뉴에서 **Windows 기능 켜기/끄기**를 엽니다.
2. **인터넷 정보 서비스**를 체크합니다.
3. 그 아래 **웹 관리 도구 → IIS 관리 스크립트 및 도구**도 체크하고 확인을 누릅니다.

### 2. IIS 확장 두 개 설치

아래 순서대로 설치합니다. 둘 다 Microsoft가 무료로 배포합니다.

1. [URL Rewrite](https://www.iis.net/downloads/microsoft/url-rewrite)
2. [Application Request Routing (ARR)](https://www.iis.net/downloads/microsoft/application-request-routing)

### 3. 이 저장소 내려받기

GitHub에서 **Code → Download ZIP**으로 받아 압축을 풀거나, 아래처럼 받습니다.

```powershell
git clone https://github.com/gongwonchong/FriendPost.git C:\FriendPost
```

폴더는 어디에 두어도 됩니다.

### 4. localhost에 연결하기

1. `iis-connect.bat`을 더블클릭하고 관리자 권한을 허용합니다.
2. 창에 **완료**가 나오면 브라우저 주소창에 `localhost/FriendPost`를 입력합니다. `localhost` 첫 화면은 건드리지 않습니다.

**실패**가 나오면 원래 IIS 설정으로 되돌려집니다. 1, 2단계가 끝났는지 확인하고 다시 실행하세요.

연결할 때 화면 파일이 IIS 폴더(보통 `C:\inetpub\wwwroot\FriendPost`)로 복사됩니다. 새 버전은 설정 창의 **업데이트** 버튼(또는 `update.bat`)으로 받습니다. GitHub에서 최신 소스를 받은 뒤 `iis-connect.bat`까지 이어서 실행합니다. `git clone`으로 받은 폴더에서만 되고, 커밋하지 않은 수정이 있으면 덮어쓰지 않고 멈춥니다.

`public` 폴더를 직접 고쳤거나 ZIP으로 새로 받았거나 폴더를 옮겼다면 `iis-connect.bat`을 다시 실행하세요.

## 처음 사용하기

1. 오른쪽 위의 **설정**(톱니바퀴) 아이콘을 누르고 그룹을 만듭니다. 화면 테마(시스템·라이트·다크)도 여기서 고릅니다.
2. 내 블로그 아이디를 적고 **모바일 목록**이나 **PC 관리**로 네이버 이웃 목록을 엽니다.
3. 가져올 이웃을 복사해 붙여넣고 **닫기**를 누릅니다.
4. 댓글창이 막히면 주소창 옆에서 이 페이지의 팝업을 허용합니다.

## 제거

`iis-disconnect.bat`을 실행한 뒤 폴더를 지웁니다.

## 구성

- `public/index.html`: 화면
- `public/data.js`: 네이버 글 받기와 이웃 목록 저장
- `iis-connect.ps1`: 화면 파일을 IIS에 복사하고, 네이버 주소 세 개(RSS, 글 목록, 댓글 수)를 이 PC의 `localhost`에만 연결
- `update.ps1`: GitHub에서 최신 소스를 받고 `iis-connect.bat` 실행

이웃 목록과 완료 표시는 쓰는 브라우저(localStorage)에만 저장됩니다. 다른 브라우저나 PC로 옮기려면 설정의 백업 저장·불러오기를 씁니다.

## 한계

- 서로이웃에게만 공개한 글과 RSS를 끈 블로그의 글은 모을 수 없습니다.
- 오래된 글과 댓글 수는 공식 API가 아닌 주소에서 받으므로 네이버가 바꾸면 안 될 수 있습니다.
- 댓글은 네이버 화면에서 직접 등록합니다. 자동 등록은 하지 않습니다.
