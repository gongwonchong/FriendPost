# 이웃 새 글

네이버 블로그에서 고른 서로이웃 그룹의 새 글과 내 블로그 글을 모아 보고, 글 옆에 네이버 댓글창을 여는 개인용 로컬 웹페이지입니다. 화면과 로직은 모두 HTML·JS이고, 브라우저가 직접 읽을 수 없는 네이버 주소(CORS)만 IIS가 대신 받아 줍니다.

## 실행

IIS에 URL Rewrite와 ARR(Application Request Routing)이 필요합니다.

1. `iis-connect.bat`을 한 번 실행합니다. 관리자 권한을 물어봅니다.
2. 주소창에 `localhost`를 입력합니다.

되돌리려면 `iis-disconnect.bat`을 실행합니다. IIS 없이 Node.js로 열려면 `start.bat`을 쓰면 됩니다.

## 구성

- `public/index.html`: 화면
- `public/data.js`: 네이버 글 받기와 이웃 목록 저장
- `iis-connect.ps1`: `public` 폴더와 네이버 주소 세 개(RSS, 글 목록, 댓글 수)를 이 PC의 `localhost`에만 연결
- `server.js`: IIS 대신 쓰는 작은 Node.js 서버

이웃 목록과 완료 표시는 쓰는 브라우저(localStorage)에만 저장됩니다. 다른 브라우저나 PC로 옮기려면 이웃 관리 화면의 백업 저장·불러오기를 씁니다.

## 한계

- 서로이웃에게만 공개한 글과 RSS를 끈 블로그의 글은 모을 수 없습니다.
- 오래된 글과 댓글 수는 공식 API가 아닌 주소에서 받으므로 네이버가 바꾸면 안 될 수 있습니다.
- 댓글은 네이버 화면에서 직접 등록합니다. 자동 등록은 하지 않습니다.
