// Full paths to Windows tools. Started by name, Windows would also look in the current folder first,
// so a stray cmd.exe/powershell.exe in the project folder could be picked up instead.
import path from "node:path";

const SYS = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
export const CMD = path.join(SYS, "cmd.exe");
export const REG = path.join(SYS, "reg.exe");
export const SHUTDOWN = path.join(SYS, "shutdown.exe");
export const POWERSHELL = path.join(SYS, "WindowsPowerShell", "v1.0", "powershell.exe");
export const NVIDIA_SMI = path.join(SYS, "nvidia-smi.exe"); // installed with the NVIDIA driver
