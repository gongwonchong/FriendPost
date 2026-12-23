# 이웃 새 글

네이버 블로그에서 고른 서로이웃 그룹의 새 글을 한곳에 모아 보고, 글 옆에 네이버 댓글창을 여는 개인용 로컬 웹페이지입니다.

## 실행

Node.js가 필요하며 따로 설치할 패키지는 없습니다.

- `start.bat`: 앱을 켜고 브라우저를 엽니다. (http://localhost:4780)
- `autostart-on.bat` / `autostart-off.bat`: Windows 로그인 때 자동 실행을 켜거나 끕니다.
- `iis-connect.bat` / `iis-disconnect.bat`: IIS를 통해 http://localhost 로 여는 연결을 켜거나 끕니다. 관리자 권한, URL Rewrite, ARR가 필요합니다.

## 구성

- `server.js`: 공개 RSS를 모으고 상태를 저장하는 서버 (이 PC에서만 접속 가능)
- `public/index.html`: 화면
- `data.json`: 이웃 목록과 완료 표시. 개인 정보라 저장소에 올리지 않습니다.

## 한계

- 서로이웃에게만 공개한 글과 RSS를 끈 블로그의 글은 모을 수 없습니다.
- 댓글은 네이버 화면에서 직접 등록합니다. 자동 등록은 하지 않습니다.
