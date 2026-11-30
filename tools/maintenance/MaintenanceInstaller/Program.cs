using System.Text.Json;using TimeDensity;
try {
  string Arg(string key) {var i=Array.IndexOf(args,key);if(i<0||i+1>=args.Length)throw new ArgumentException("缺少 "+key);return args[i+1];}
  if(args.Length==0)throw new ArgumentException("用法：InstallMaintenance apply --root <便携目录> --package <维护包.zip> --confirm | recover --root <便携目录> --confirm | verify --package <维护包.zip>");
  if(args[0]=="verify") {Console.WriteLine(JsonSerializer.Serialize(new{ok=true,manifest=MaintenanceTools.Validate(Arg("--package"))}));return 0;}
  if(!args.Contains("--confirm"))throw new ArgumentException("请先阅读维护指南，确认关闭程序并备份后提供 --confirm");
  var root=Arg("--root");
  if(args[0]=="recover")MaintenanceTools.Recover(root);
  else if(args[0]=="apply") {var backupId=MaintenanceTools.Apply(root,Arg("--package"));Console.WriteLine(JsonSerializer.Serialize(new{ok=true,backupId}));return 0;}
  else throw new ArgumentException("未知命令");
  Console.WriteLine(JsonSerializer.Serialize(new{ok=true}));return 0;
} catch(Exception e) {Console.WriteLine(JsonSerializer.Serialize(new{ok=false,error=e.Message}));return 1;}
