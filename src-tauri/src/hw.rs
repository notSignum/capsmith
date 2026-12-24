//! Tiny hardware monitor: CPU, RAM, and NVIDIA GPU (via NVML, loaded at runtime if present).

use parking_lot::Mutex;
use serde::Serialize;
use sysinfo::{ProcessesToUpdate, System};

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct GpuStats {
    pub name: String,
    pub util: f32,
    pub vram_used: u64,
    pub vram_total: u64,
    pub temp: Option<u32>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct HwStats {
    pub cpu: f32,
    pub cores: usize,
    pub ram_used: u64,
    pub ram_total: u64,
    pub app_ram: u64,
    pub gpu: Option<GpuStats>,
}

pub struct HwMonitor {
    sys: Mutex<System>,
    nvml: Option<nvml_wrapper::Nvml>,
}

impl Default for HwMonitor {
    fn default() -> Self {
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        Self { sys: Mutex::new(sys), nvml: nvml_wrapper::Nvml::init().ok() }
    }
}

impl HwMonitor {
    pub fn sample(&self) -> HwStats {
        let mut sys = self.sys.lock();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let pid = sysinfo::get_current_pid().ok();
        let mut app_ram = 0;
        if let Some(pid) = pid {
            sys.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
            if let Some(p) = sys.process(pid) {
                app_ram = p.memory();
            }
        }
        let gpu = self.nvml.as_ref().and_then(|n| {
            let d = n.device_by_index(0).ok()?;
            let util = d.utilization_rates().ok().map(|u| u.gpu as f32).unwrap_or(0.0);
            let mem = d.memory_info().ok();
            Some(GpuStats {
                name: d.name().unwrap_or_default(),
                util,
                vram_used: mem.as_ref().map(|m| m.used).unwrap_or(0),
                vram_total: mem.as_ref().map(|m| m.total).unwrap_or(0),
                temp: d.temperature(nvml_wrapper::enum_wrappers::device::TemperatureSensor::Gpu).ok(),
            })
        });
        HwStats {
            cpu: sys.global_cpu_usage(),
            cores: sys.cpus().len(),
            ram_used: sys.used_memory(),
            ram_total: sys.total_memory(),
            app_ram,
            gpu,
        }
    }
}
