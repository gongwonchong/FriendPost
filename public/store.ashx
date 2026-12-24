<%@ WebHandler Language="C#" Class="FriendPostStore" %>
<%@ Assembly Name="System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a" %>
// 로그인과 계정 관리, MSSQL 저장(선택 기능)을 맡는다.
// 접속 정보: 이 PC에서 시스템 관리자로 로그인했을 때만   목록: 이 PC이거나 권한을 받은 계정으로 로그인한 기기   계정 관리: 시스템 관리자만
// GET ?me            {"pc":이 PC인지,"user":로그인한 아이디,"admin":시스템 관리자인지,"waiting":권한을 기다리는지,"pending":기다리는 계정 수(시스템 관리자에게만),"account":계정이 하나라도 있는지,"ready":MSSQL에 연결해 두었는지}
// POST ?first        계정이 하나도 없을 때 이 PC에서 처음 만드는 계정. 시스템 관리자가 된다
// POST ?join         회원가입. 시스템 관리자가 권한을 줄 때까지 다른 기기에서 목록을 볼 수 없다
// POST ?login, ?logout
// POST ?password     자기 비밀번호 바꾸기 {"password":지금 비밀번호,"next":새 비밀번호}. 로그인한 본인만
// POST ?otp          인증 앱 등록 {"action":"start","password"} → {"secret"} / {"action":"confirm","code"} / {"action":"off","password"}. 로그인한 본인만
// POST ?recover      비밀번호를 잊었을 때 {"user","code":인증 앱 번호,"next":새 비밀번호}
// POST ?reset        목록과 완료 표시를 비운다(시스템 관리자만)
// GET, POST ?accounts  계정 목록 / {"action":"role","user","role":"wait"|"user"|"admin"} / {"action":"remove","user"}
// GET ?config        접속 정보(비밀번호 제외)
// POST ?connect      설정 창에서 입력한 주소·아이디·비밀번호로 접속해 보고, 되면 App_Data에 암호화해 둔다
// GET                {"rev":번호,"data":목록}. 아직 저장한 적이 없으면 번호가 0이다
// POST ?rev=읽은번호  그 사이 다른 곳에서 바꾸지 않았을 때만 저장한다(아니면 409)
using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web;
using System.Web.Script.Serialization;

public class FriendPostStore : IHttpHandler
{
    static readonly byte[] Purpose = Encoding.UTF8.GetBytes("FriendPost MSSQL");
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 256 * 1024 };

    public bool IsReusable { get { return true; } }

    public void ProcessRequest(HttpContext context)
    {
        HttpRequest req = context.Request;
        HttpResponse res = context.Response;
        res.TrySkipIisCustomErrors = true;
        res.Cache.SetCacheability(HttpCacheability.NoCache);
        res.Cache.SetNoStore();
        // 다른 웹사이트는 이 머리글을 붙일 수 없다(CORS)
        if (req.Headers["X-FriendPost"] != "1") { Fail(res, 403, "header"); return; }
        string file = context.Server.MapPath("App_Data/friendpost-db.dat");
        string ask = req.Url.Query.TrimStart('?');
        string accounts = context.Server.MapPath("App_Data/friendpost-accounts.json");
        try
        {
            bool pc = FromThisPc(req), post = req.HttpMethod == "POST";
            if (post && ask == "logout") { SetCookie(req, res, "", DateTime.UtcNow.AddDays(-1)); Send(res, 200, "{\"ok\":true}"); return; }
            if (post && ask == "login") { Login(req, res, accounts, Body(req)); return; }
            if (post && ask == "first") { if (pc) First(req, res, accounts, Body(req)); else Fail(res, 403, "remote"); return; }
            if (post && ask == "join") { Join(req, res, accounts, Body(req)); return; }
            if (post && ask == "recover") { Recover(req, res, accounts, Body(req)); return; }
            List<Account> all = LoadAccounts(accounts);
            Account me = Current(req, all);
            if (!post && ask == "me")
            {
                Send(res, 200, Json.Serialize(new Dictionary<string, object> { { "pc", pc }, { "user", me == null ? "" : me.User }, { "admin", me != null && me.Admin }, { "waiting", me != null && me.Waiting }, { "pending", me != null && me.Admin ? all.FindAll(x => x.Waiting).Count : 0 }, { "otp", me != null && me.OtpKey != null }, { "account", all.Count > 0 }, { "ready", File.Exists(file) } }));
                return;
            }
            if (post && ask == "password") { if (me == null) Fail(res, 403, "signin"); else ChangePassword(req, res, accounts, me, Body(req)); return; }
            if (post && ask == "otp") { if (me == null) Fail(res, 403, "signin"); else Otp(res, accounts, me, Body(req)); return; }
            bool setup = ask == "config" || ask == "connect", manage = ask == "accounts", reset = ask == "reset";
            if (setup && !pc) { Fail(res, 403, "remote"); return; }
            if (me == null && (setup || manage || reset || !pc)) { Fail(res, 403, all.Count == 0 ? "noaccount" : "signin"); return; }
            if ((setup || manage || reset) && !me.Admin) { Fail(res, 403, "admin"); return; }
            if (!pc && me.Waiting) { Fail(res, 403, "waiting"); return; }
            if (manage) { if (post) Manage(res, accounts, me, Body(req)); else Send(res, 200, List(all)); return; }
            if (req.HttpMethod == "GET" && ask == "config") Config(res, file);
            else if (req.HttpMethod == "POST" && ask == "connect") Connect(res, file, Body(req));
            else if (post && reset) Reset(res, file);
            else if (req.HttpMethod == "GET") Read(res, file);
            else if (req.HttpMethod == "POST") Write(res, file, req.QueryString["rev"], Body(req));
            else Fail(res, 405, "method");
        }
        catch (SqlException e) { Fail(res, 503, Why(e)); }
        catch (FileNotFoundException) { Fail(res, 404, "setup"); }
        catch (DirectoryNotFoundException) { Fail(res, 404, "setup"); }
        catch (CryptographicException) { Fail(res, 404, "setup"); } // 다른 PC에서 옮겨 온 파일은 풀 수 없으므로 다시 입력받는다
        catch (UnauthorizedAccessException) { Fail(res, 500, "write"); }
        catch (Exception) { Fail(res, 500, "error"); } // 자세한 내용은 화면으로 내보내지 않는다
    }

    static void Config(HttpResponse res, string file)
    {
        if (!File.Exists(file)) { Send(res, 200, "{\"ready\":false}"); return; }
        SqlConnectionStringBuilder b = new SqlConnectionStringBuilder(Load(file));
        Send(res, 200, Json.Serialize(new Dictionary<string, object> { { "ready", true }, { "server", b.DataSource }, { "database", b.InitialCatalog }, { "user", b.UserID } }));
    }

    static void Connect(HttpResponse res, string file, string body)
    {
        Dictionary<string, object> d;
        try { d = Json.Deserialize<Dictionary<string, object>>(body); } catch (Exception) { d = null; }
        string server = Text(d, "server"), database = Text(d, "database"), user = Text(d, "user"), password = Text(d, "password");
        if (server == "" || database == "" || user == "" || password == "" || server.Length > 200 || database.Length > 100) { Fail(res, 400, "empty"); return; }
        SqlConnectionStringBuilder b = new SqlConnectionStringBuilder();
        b.DataSource = server;
        b.InitialCatalog = database;
        b.UserID = user;
        b.Password = password;
        b.ConnectTimeout = 8;
        b.Encrypt = true; // 직접 만든 인증서를 쓰는 SQL Server가 많아 인증서 확인은 하지 않는다
        b.TrustServerCertificate = true;
        b.ApplicationName = "FriendPost";
        try { Prepare(b.ConnectionString); }
        catch (SqlException e)
        {
            if (e.Number != 4060) throw; // 4060: 그 이름의 데이터베이스가 없거나 열 수 없다
            SqlConnectionStringBuilder m = new SqlConnectionStringBuilder(b.ConnectionString) { InitialCatalog = "master" };
            using (SqlConnection db = new SqlConnection(m.ConnectionString))
            using (SqlCommand cmd = db.CreateCommand())
            {
                db.Open();
                cmd.CommandText = "IF DB_ID(@name) IS NULL BEGIN DECLARE @sql nvarchar(400) = N'CREATE DATABASE ' + QUOTENAME(@name); EXEC (@sql) END";
                cmd.Parameters.Add("@name", SqlDbType.NVarChar, 128).Value = database;
                cmd.ExecuteNonQuery();
            }
            SqlConnection.ClearAllPools();
            Prepare(b.ConnectionString);
        }
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllBytes(file, ProtectedData.Protect(Encoding.UTF8.GetBytes(b.ConnectionString), Purpose, DataProtectionScope.LocalMachine));
        }
        catch (UnauthorizedAccessException) { Fail(res, 500, "write"); return; }
        Send(res, 200, "{\"ok\":true}");
    }

    // ---------- MSSQL ----------
    // FriendPostInfo: 저장 번호와 내 블로그 아이디(한 줄)   FriendPostGroups: 그룹   FriendPostNeighbors: 이웃   FriendPostMarks: 완료·넘김 표시
    // 화면과는 JSON으로 주고받고, 저장할 때 테이블별로 나눈다. 순서는 SortNo, 시각은 UTC다.
    // 자바스크립트처럼 대소문자를 구분하도록 키는 BIN2로 비교한다.
    const string Tables = @"SET XACT_ABORT ON; SET NOCOUNT ON;
BEGIN TRAN;
EXEC sp_getapplock @Resource = N'FriendPost', @LockMode = N'Exclusive';
IF OBJECT_ID(N'dbo.FriendPostInfo') IS NULL
  CREATE TABLE dbo.FriendPostInfo (Id int NOT NULL PRIMARY KEY CHECK (Id = 1), Rev int NOT NULL, MyId varchar(40) NOT NULL, SavedAt datetime2(0) NULL);
IF OBJECT_ID(N'dbo.FriendPostGroups') IS NULL
  CREATE TABLE dbo.FriendPostGroups (Name nvarchar(30) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY, SortNo int NOT NULL);
IF OBJECT_ID(N'dbo.FriendPostNeighbors') IS NULL
  CREATE TABLE dbo.FriendPostNeighbors (BlogId varchar(40) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY, Name nvarchar(200) NOT NULL, GroupName nvarchar(30) COLLATE Latin1_General_100_BIN2 NOT NULL, SortNo int NOT NULL);
IF OBJECT_ID(N'dbo.FriendPostMarks') IS NULL
  CREATE TABLE dbo.FriendPostMarks (BlogId varchar(40) COLLATE Latin1_General_100_BIN2 NOT NULL, LogNo varchar(20) NOT NULL, Status varchar(4) NOT NULL CHECK (Status IN ('done', 'skip')), MarkedAt datetime2(3) NOT NULL, PRIMARY KEY (BlogId, LogNo));
IF NOT EXISTS (SELECT 1 FROM dbo.FriendPostInfo) INSERT dbo.FriendPostInfo (Id, Rev, MyId) VALUES (1, 0, '');
COMMIT;";

    // 읽는 도중에 다른 기기가 저장해 앞뒤가 섞이지 않도록, 번호 줄을 잡고 읽는다
    const string ReadAll = @"SET XACT_ABORT ON; SET NOCOUNT ON;
BEGIN TRAN;
SELECT Rev, MyId FROM dbo.FriendPostInfo WITH (HOLDLOCK) WHERE Id = 1;
SELECT Name FROM dbo.FriendPostGroups ORDER BY SortNo;
SELECT BlogId, Name, GroupName FROM dbo.FriendPostNeighbors ORDER BY SortNo;
SELECT BlogId, LogNo, Status, DATEDIFF_BIG(millisecond, '19700101', MarkedAt) FROM dbo.FriendPostMarks;
COMMIT;";

    // @rev가 NULL이면(초기화) 번호를 확인하지 않는다. 번호가 다르면 아무것도 바꾸지 않고 빈 결과를 돌려준다.
    const string SaveAll = @"SET XACT_ABORT ON; SET NOCOUNT ON;
DECLARE @now int;
BEGIN TRAN;
UPDATE dbo.FriendPostInfo SET @now = Rev = Rev + 1, MyId = ISNULL(JSON_VALUE(@data, '$.myId'), ''), SavedAt = SYSUTCDATETIME() WHERE Id = 1 AND (@rev IS NULL OR Rev = @rev);
IF @now IS NOT NULL
BEGIN
  DELETE dbo.FriendPostGroups;
  INSERT dbo.FriendPostGroups (Name, SortNo)
    SELECT value, CAST([key] AS int) FROM OPENJSON(@data, '$.groups');
  DELETE dbo.FriendPostNeighbors;
  INSERT dbo.FriendPostNeighbors (BlogId, Name, GroupName, SortNo)
    SELECT JSON_VALUE(value, '$.id'), LEFT(ISNULL(JSON_VALUE(value, '$.name'), N''), 200), ISNULL(JSON_VALUE(value, '$.group'), N''), CAST([key] AS int) FROM OPENJSON(@data, '$.neighbors');
  DELETE dbo.FriendPostMarks;
  INSERT dbo.FriendPostMarks (BlogId, LogNo, Status, MarkedAt)
    SELECT LEFT(m.[key], s.pos - 1), SUBSTRING(m.[key], s.pos + 1, 20), JSON_VALUE(m.value, '$.status'), DATEADD(millisecond, CAST(t.ms % 1000 AS int), DATEADD(second, CAST(t.ms / 1000 AS int), CAST('19700101' AS datetime2(3))))
    FROM OPENJSON(@data, '$.marks') m
    CROSS APPLY (SELECT CHARINDEX('/', m.[key]) AS pos) s
    CROSS APPLY (SELECT TRY_CAST(JSON_VALUE(m.value, '$.at') AS bigint) AS v) a
    CROSS APPLY (SELECT CASE WHEN a.v BETWEEN 0 AND 2147483647000 THEN a.v ELSE 0 END AS ms) t;
END
COMMIT;
IF @now IS NOT NULL SELECT @now;";
    const string Blank = "{\"myId\":\"\",\"groups\":[],\"neighbors\":[],\"marks\":{}}";
    static string prepared; // 테이블을 확인해 둔 접속 정보

    // 없는 테이블만 만든다. 이미 있으면 내용은 건드리지 않는다.
    static void Prepare(string connection)
    {
        using (SqlConnection db = new SqlConnection(connection))
        using (SqlCommand cmd = new SqlCommand(Tables, db)) { db.Open(); cmd.ExecuteNonQuery(); }
        prepared = connection;
    }
    // 업데이트로 테이블이 바뀌어도 다시 연결하지 않고 쓰도록, 앱이 켜진 뒤 처음 쓸 때 한 번 확인한다
    static SqlConnection Open(string file)
    {
        string connection = Load(file);
        if (prepared != connection) Prepare(connection);
        SqlConnection db = new SqlConnection(connection);
        db.Open();
        return db;
    }

    static void Read(HttpResponse res, string file)
    {
        int rev;
        string myId;
        List<string> groups = new List<string>();
        List<object> neighbors = new List<object>();
        Dictionary<string, object> marks = new Dictionary<string, object>();
        using (SqlConnection db = Open(file))
        using (SqlCommand cmd = new SqlCommand(ReadAll, db))
        using (SqlDataReader row = cmd.ExecuteReader())
        {
            if (!row.Read()) { Fail(res, 404, "setup"); return; }
            rev = row.GetInt32(0);
            myId = row.GetString(1);
            row.NextResult();
            while (row.Read()) groups.Add(row.GetString(0));
            row.NextResult();
            while (row.Read()) neighbors.Add(new Dictionary<string, object> { { "id", row.GetString(0) }, { "name", row.GetString(1) }, { "group", row.GetString(2) } });
            row.NextResult();
            while (row.Read()) marks[row.GetString(0) + "/" + row.GetString(1)] = new Dictionary<string, object> { { "status", row.GetString(2) }, { "at", row.GetInt64(3) } };
        }
        JavaScriptSerializer big = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        Send(res, 200, big.Serialize(new Dictionary<string, object> { { "rev", rev }, { "data", new Dictionary<string, object> { { "myId", myId }, { "groups", groups }, { "neighbors", neighbors }, { "marks", marks } } } }));
    }

    static void Write(HttpResponse res, string file, string revText, string data)
    {
        int rev;
        if (!int.TryParse(revText, out rev) || !data.StartsWith("{")) { Fail(res, 400, "bad"); return; }
        object saved = Save(file, rev, data);
        if (saved == null) Fail(res, 409, "changed"); else Send(res, 200, "{\"rev\":" + saved + "}");
    }

    // 이웃 목록과 완료 표시를 비운다. 번호를 올려, 열려 있던 다른 화면이 옛 목록으로 덮어쓰지 못하게 한다.
    static void Reset(HttpResponse res, string file)
    {
        object saved = Save(file, DBNull.Value, Blank);
        if (saved == null) Fail(res, 404, "setup"); else Send(res, 200, "{\"rev\":" + saved + "}");
    }

    static object Save(string file, object rev, string data)
    {
        using (SqlConnection db = Open(file))
        using (SqlCommand cmd = new SqlCommand(SaveAll, db))
        {
            cmd.Parameters.Add("@data", SqlDbType.NVarChar, -1).Value = data;
            cmd.Parameters.Add("@rev", SqlDbType.Int).Value = rev;
            return cmd.ExecuteScalar();
        }
    }

    // ---------- 계정 ----------
    // 비밀번호는 되돌릴 수 없게 바꾼 값만 남긴다
    public class Account { public string User { get; set; } public bool Admin { get; set; } public bool Waiting { get; set; } public string Salt { get; set; } public string Hash { get; set; }
        // 인증 앱(OTP): 쓰는 키, 등록 중인 키(둘 다 이 PC에서만 풀 수 있게 암호화), 마지막으로 쓴 번호의 시각, 잇달아 틀린 횟수
        public string OtpKey { get; set; } public string OtpNew { get; set; } public long OtpUsed { get; set; } public int OtpMiss { get; set; } }
    const int MaxFails = 10, Days = 90, MaxAccounts = 50, MaxWaiting = 20;
    const string CookieName = "friendpost-login";
    static readonly object Gate = new object();
    static int fails;
    static DateTime failsSince;

    static List<Account> LoadAccounts(string file) { lock (Gate) return File.Exists(file) ? Json.Deserialize<List<Account>>(File.ReadAllText(file, Encoding.UTF8)) : new List<Account>(); }
    static void SaveAccounts(string file, List<Account> all)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        File.WriteAllText(file + ".new", Json.Serialize(all), new UTF8Encoding(false));
        if (File.Exists(file)) File.Replace(file + ".new", file, null); else File.Move(file + ".new", file); // 쓰다가 끊겨도 원래 파일이 남는다
    }
    static Account Find(List<Account> all, string user) { return all.Find(x => string.Equals(x.User, user, StringComparison.OrdinalIgnoreCase)); }
    static string HashOf(string password, string salt) { using (Rfc2898DeriveBytes d = new Rfc2898DeriveBytes(password, Convert.FromBase64String(salt), 50000)) return Convert.ToBase64String(d.GetBytes(32)); }
    static void SetPassword(Account a, string password)
    {
        byte[] salt = new byte[16];
        using (RandomNumberGenerator r = RandomNumberGenerator.Create()) r.GetBytes(salt);
        a.Salt = Convert.ToBase64String(salt);
        a.Hash = HashOf(password, a.Salt);
    }
    static bool Same(string a, string b) { int diff = a.Length ^ b.Length; for (int i = 0; i < a.Length && i < b.Length; i++) diff |= a[i] ^ b[i]; return diff == 0; }
    static bool GoodUser(string user) { return user.Length > 0 && user.Length <= 50; }
    static bool GoodPassword(string password) { return password.Length >= 8 && password.Length <= 100; }
    static Dictionary<string, object> Parse(string body) { try { return Json.Deserialize<Dictionary<string, object>>(body); } catch (Exception) { return null; } }
    static string List(List<Account> all) { return Json.Serialize(all.ConvertAll(x => new Dictionary<string, object> { { "user", x.User }, { "role", x.Admin ? "admin" : x.Waiting ? "wait" : "user" } })); }

    static void First(HttpRequest req, HttpResponse res, string file, string body)
    {
        Dictionary<string, object> d = Parse(body);
        string user = Text(d, "user"), password = Text(d, "password");
        if (!GoodUser(user) || !GoodPassword(password)) { Fail(res, 400, "short"); return; }
        Account a = new Account { User = user, Admin = true };
        SetPassword(a, password);
        lock (Gate)
        {
            if (LoadAccounts(file).Count > 0) { Fail(res, 403, "signin"); return; }
            SaveAccounts(file, new List<Account> { a });
        }
        SignIn(req, res, a);
    }

    // 누구나 가입할 수 있으므로, 권한을 기다리는 계정 수를 제한해 마구 만들지 못하게 한다
    static void Join(HttpRequest req, HttpResponse res, string file, string body)
    {
        Dictionary<string, object> d = Parse(body);
        string user = Text(d, "user"), password = Text(d, "password");
        if (!GoodUser(user) || !GoodPassword(password)) { Fail(res, 400, "short"); return; }
        Account a = new Account { User = user, Waiting = true };
        lock (Gate)
        {
            List<Account> all = LoadAccounts(file);
            if (all.Count == 0) { Fail(res, 403, "noaccount"); return; }
            if (Find(all, user) != null) { Fail(res, 400, "exists"); return; }
            if (all.Count >= MaxAccounts || all.FindAll(x => x.Waiting).Count >= MaxWaiting) { Fail(res, 400, "many"); return; }
            SetPassword(a, password);
            all.Add(a);
            SaveAccounts(file, all);
        }
        SignIn(req, res, a);
    }

    // 자기 계정은 바꾸거나 지울 수 없으므로 시스템 관리자가 적어도 한 명은 남는다
    static void Manage(HttpResponse res, string file, Account me, string body)
    {
        Dictionary<string, object> d = Parse(body);
        string action = Text(d, "action"), role = Text(d, "role");
        lock (Gate)
        {
            List<Account> all = LoadAccounts(file);
            Account self = Find(all, me.User), a = Find(all, Text(d, "user"));
            if (self == null || !self.Admin) { Fail(res, 403, "admin"); return; } // 그 사이 다른 시스템 관리자가 권한을 뺐다
            if (a == null) { Fail(res, 400, "nouser"); return; }
            if (a == self) { Fail(res, 400, "self"); return; }
            if (action == "remove") all.Remove(a);
            else if (action == "role" && (role == "wait" || role == "user" || role == "admin")) { a.Admin = role == "admin"; a.Waiting = role == "wait"; }
            else { Fail(res, 400, "bad"); return; }
            SaveAccounts(file, all);
            Send(res, 200, List(all));
        }
    }

    // 로그인해 둔 기기를 잠깐 쓴 사람이 바꾸지 못하게 지금 비밀번호를 확인한다. 바꾸면 이 기기 말고는 모두 로그아웃된다.
    static void ChangePassword(HttpRequest req, HttpResponse res, string file, Account me, string body)
    {
        Dictionary<string, object> d = Parse(body);
        string password = Text(d, "password"), next = Text(d, "next");
        if (!GoodPassword(next)) { Fail(res, 400, "short"); return; }
        Account a;
        lock (Gate)
        {
            List<Account> all = LoadAccounts(file);
            a = Find(all, me.User);
            if (a == null || a.Hash != me.Hash) { Fail(res, 403, "signin"); return; } // 그 사이 지워졌거나 다른 기기에서 바꿨다
            if (TooMany()) { Fail(res, 403, "locked"); return; }
            if (password.Length > 100 || !Same(HashOf(password, a.Salt), a.Hash)) { Missed(); Fail(res, 403, "wrongnow"); return; }
            SetPassword(a, next);
            SaveAccounts(file, all);
        }
        SignIn(req, res, a);
    }

    // ---------- 인증 앱(OTP, RFC 6238) ----------
    // 30초마다 바뀌는 6자리 번호. 비밀번호를 잊었을 때 본인 확인에만 쓰고, 평소 로그인에는 묻지 않는다.
    // 번호가 짧으므로 한 시간에 5번, 다음 로그인까지 계정마다 20번 틀리면 막아 하나씩 넣어 보지 못하게 한다.
    const int MaxOtpHour = 5, MaxOtpMiss = 20;
    const string Base32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    static readonly byte[] OtpPurpose = Encoding.UTF8.GetBytes("FriendPost OTP");
    static int otpFails;
    static DateTime otpSince;

    static void Otp(HttpResponse res, string file, Account me, string body)
    {
        Dictionary<string, object> d = Parse(body);
        string action = Text(d, "action"), password = Text(d, "password"), secret = null;
        lock (Gate)
        {
            List<Account> all = LoadAccounts(file);
            Account a = Find(all, me.User);
            if (a == null || a.Hash != me.Hash) { Fail(res, 403, "signin"); return; }
            if (action == "start" || action == "off")
            {
                if (TooMany()) { Fail(res, 403, "locked"); return; }
                if (password.Length > 100 || !Same(HashOf(password, a.Salt), a.Hash)) { Missed(); Fail(res, 403, "wrongnow"); return; }
            }
            if (action == "start")
            {
                byte[] key = new byte[20];
                using (RandomNumberGenerator r = RandomNumberGenerator.Create()) r.GetBytes(key);
                a.OtpNew = Convert.ToBase64String(ProtectedData.Protect(key, OtpPurpose, DataProtectionScope.LocalMachine));
                secret = ToBase32(key);
            }
            else if (action == "confirm")
            {
                long step = Matched(a.OtpNew, Text(d, "code"), 0);
                if (step == 0) { Fail(res, 400, "badcode"); return; }
                a.OtpKey = a.OtpNew;
                a.OtpNew = null;
                a.OtpUsed = step;
                a.OtpMiss = 0;
            }
            else if (action == "off") { a.OtpKey = a.OtpNew = null; a.OtpUsed = 0; a.OtpMiss = 0; }
            else { Fail(res, 400, "bad"); return; }
            SaveAccounts(file, all);
        }
        Send(res, 200, secret == null ? "{\"ok\":true}" : "{\"secret\":\"" + secret + "\"}");
    }

    // 없는 아이디인지, 등록하지 않은 계정인지, 번호가 틀렸는지는 구분해 알려주지 않는다
    static void Recover(HttpRequest req, HttpResponse res, string file, string body)
    {
        Dictionary<string, object> d = Parse(body);
        string next = Text(d, "next");
        if (!GoodPassword(next)) { Fail(res, 400, "short"); return; }
        Account a;
        lock (Gate)
        {
            if (DateTime.UtcNow - otpSince > TimeSpan.FromHours(1)) otpFails = 0;
            if (otpFails >= MaxOtpHour) { Fail(res, 403, "otplocked"); return; }
            List<Account> all = LoadAccounts(file);
            a = Find(all, Text(d, "user"));
            long step = a == null || a.OtpMiss >= MaxOtpMiss ? 0 : Matched(a.OtpKey, Text(d, "code"), a.OtpUsed);
            if (step == 0)
            {
                if (otpFails++ == 0) otpSince = DateTime.UtcNow;
                if (a != null && a.OtpKey != null && a.OtpMiss < MaxOtpMiss) { a.OtpMiss++; SaveAccounts(file, all); }
                Fail(res, 403, "wrongotp");
                return;
            }
            a.OtpUsed = step;
            a.OtpMiss = 0;
            SetPassword(a, next);
            SaveAccounts(file, all);
        }
        SignIn(req, res, a);
    }

    // 맞으면 그 번호의 시각(30초 단위), 아니면 0. 시계가 조금 달라도 되게 앞뒤 30초까지 받고, 한 번 쓴 번호는 다시 받지 않는다.
    static long Matched(string box, string code, long used)
    {
        code = code.Replace(" ", "");
        if (box == null || code.Length != 6) return 0;
        byte[] key;
        try { key = ProtectedData.Unprotect(Convert.FromBase64String(box), OtpPurpose, DataProtectionScope.LocalMachine); }
        catch (CryptographicException) { return 0; } // 다른 PC에서 옮겨 온 파일
        long now = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds / 30;
        for (long step = now - 1; step <= now + 1; step++) if (step > used && Same(code, CodeAt(key, step))) return step;
        return 0;
    }
    static string CodeAt(byte[] key, long step)
    {
        byte[] count = BitConverter.GetBytes(step);
        if (BitConverter.IsLittleEndian) Array.Reverse(count);
        using (HMACSHA1 h = new HMACSHA1(key))
        {
            byte[] x = h.ComputeHash(count);
            int at = x[19] & 15;
            return (((x[at] & 127) << 24 | x[at + 1] << 16 | x[at + 2] << 8 | x[at + 3]) % 1000000).ToString("D6");
        }
    }
    static string ToBase32(byte[] data)
    {
        StringBuilder s = new StringBuilder();
        int hold = 0, bits = 0;
        foreach (byte b in data)
        {
            hold = (hold << 8 | b) & 0xFFFF;
            for (bits += 8; bits >= 5; bits -= 5) s.Append(Base32[hold >> (bits - 5) & 31]);
        }
        return s.ToString(); // 20바이트는 32글자로 나누어떨어진다
    }

    // 로그인과 비밀번호 확인이 틀린 횟수를 함께 센다. Gate 안에서만 부른다.
    static bool TooMany()
    {
        if (DateTime.UtcNow - failsSince > TimeSpan.FromMinutes(10)) fails = 0;
        return fails >= MaxFails;
    }
    static void Missed() { if (fails++ == 0) failsSince = DateTime.UtcNow; }

    // 10분 안에 10번 틀리면 새 로그인을 잠시 막는다. 이미 로그인한 기기는 그대로 쓴다.
    static void Login(HttpRequest req, HttpResponse res, string file, string body)
    {
        Dictionary<string, object> d = Parse(body);
        string user = Text(d, "user"), password = Text(d, "password");
        Account a;
        lock (Gate)
        {
            List<Account> all = LoadAccounts(file);
            if (all.Count == 0) { Fail(res, 403, "noaccount"); return; }
            if (TooMany()) { Fail(res, 403, "locked"); return; }
            a = Find(all, user);
            Account check = a ?? all[0]; // 없는 아이디도 같은 시간이 걸리게 한다
            if (password.Length > 100 || !Same(HashOf(password, check.Salt), check.Hash) || a == null)
            {
                Missed();
                Fail(res, 403, "wrong");
                return;
            }
            if (a.OtpMiss > 0) { a.OtpMiss = 0; SaveAccounts(file, all); }
        }
        SignIn(req, res, a);
    }

    // 로그인 표시는 그 계정의 비밀번호 값으로 서명하므로, 비밀번호를 바꾸거나 계정을 지우면 바로 풀린다
    static string Sign(Account a, long until) { using (HMACSHA256 h = new HMACSHA256(Encoding.ASCII.GetBytes(a.Salt + a.Hash))) return HttpServerUtility.UrlTokenEncode(h.ComputeHash(Encoding.UTF8.GetBytes(until + " " + a.User))); }
    static void SignIn(HttpRequest req, HttpResponse res, Account a) { AddLogin(req, res, a); Send(res, 200, "{\"ok\":true}"); }
    static void AddLogin(HttpRequest req, HttpResponse res, Account a)
    {
        DateTime until = DateTime.UtcNow.AddDays(Days);
        SetCookie(req, res, HttpServerUtility.UrlTokenEncode(Encoding.UTF8.GetBytes(a.User)) + "." + until.Ticks + "." + Sign(a, until.Ticks), until);
    }
    static Account Current(HttpRequest req, List<Account> all)
    {
        HttpCookie cookie = req.Cookies[CookieName];
        string[] part = (cookie == null ? "" : cookie.Value ?? "").Split('.');
        long until;
        if (part.Length != 3 || !long.TryParse(part[1], out until) || until < DateTime.UtcNow.Ticks) return null;
        byte[] name;
        try { name = HttpServerUtility.UrlTokenDecode(part[0]); } catch (FormatException) { return null; }
        Account a = name == null ? null : Find(all, Encoding.UTF8.GetString(name));
        return a != null && Same(part[2], Sign(a, until)) ? a : null;
    }
    static void SetCookie(HttpRequest req, HttpResponse res, string value, DateTime until)
    {
        string path = req.Path.Substring(0, req.Path.LastIndexOf('/') + 1);
        bool secure = req.IsSecureConnection || req.Headers["X-Forwarded-Proto"] == "https";
        res.AppendHeader("Set-Cookie", CookieName + "=" + value + "; Path=" + Uri.EscapeUriString(path) + "; Expires=" + until.ToString("r") + "; HttpOnly; SameSite=Strict" + (secure ? "; Secure" : ""));
    }

    static string Load(string file) { return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(file), Purpose, DataProtectionScope.LocalMachine)); }
    static string Text(Dictionary<string, object> d, string key) { object v; return d != null && d.TryGetValue(key, out v) && v is string ? (key == "password" || key == "next" ? (string)v : ((string)v).Trim()) : ""; }
    static string Body(HttpRequest req) { using (StreamReader r = new StreamReader(req.InputStream, new UTF8Encoding(false))) return r.ReadToEnd(); }

    static string Why(SqlException e)
    {
        switch (e.Number)
        {
            case 18456: case 18452: case 18486: case 18487: case 18488: return "login";
            case 4060: case 916: case 262: case 229: case 2760: return "permission";
            default: return e.Class >= 20 || e.Number <= 0 ? "server" : "query " + e.Number; // 연결은 됐는데 쿼리가 실패하면 번호만 알려준다
        }
    }

    // 터널이나 프록시를 거친 외부 접속도 이 PC에서 온 것처럼 보이므로, 거쳐 온 표시가 있으면 막는다
    static bool FromThisPc(HttpRequest req)
    {
        foreach (string name in new[] { "X-Forwarded-For", "X-Forwarded-Host", "Forwarded", "X-Real-IP", "CF-Connecting-IP", "Via" })
            if (req.Headers[name] != null) return false;
        return req.IsLocal;
    }

    static void Fail(HttpResponse res, int code, string why) { Send(res, code, "{\"error\":\"" + why + "\"}"); }
    static void Send(HttpResponse res, int code, string json)
    {
        res.Clear();
        res.StatusCode = code;
        res.ContentType = "application/json; charset=utf-8";
        res.Write(json);
    }
}
