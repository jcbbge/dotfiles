"""Real MLX allocator and production eviction tests; no model download or mocks."""
import gc
import runpy
import time
import unittest
from importlib import import_module
from pathlib import Path
from types import SimpleNamespace

import mlx.core as mx

shim = runpy.run_path(str(Path(__file__).with_name("mlx-memory-server.py")))
shim["install_cleanup"]()
module = import_module("mlx_omni_server.chat.mlx.wrapper_cache")


class CleanupTest(unittest.TestCase):
    def tearDown(self):
        gc.collect()
        mx.clear_cache()

    def test_releases_real_unused_allocations(self):
        value = mx.ones((4096, 4096), dtype=mx.float32)
        mx.eval(value)
        del value
        gc.collect()
        self.assertGreaterEqual(mx.get_cache_memory(), 64 * 1024 * 1024)
        module.clear_mlx_memory()
        self.assertEqual(mx.get_cache_memory(), 0)

    def test_expired_wrapper_releases_tensor_and_allocator(self):
        cache = module.MLXWrapperCache(ttl_seconds=1, cleanup_interval=3600)
        try:
            baseline = mx.get_active_memory()
            key = module.WrapperCacheKey("allocator-test")
            wrapper = SimpleNamespace(model=mx.ones((4096, 4096), dtype=mx.float32))
            mx.eval(wrapper.model)
            cache._cache[key] = wrapper
            cache._access_times[key] = time.time() - 2
            del wrapper
            with cache._lock:
                evicted = cache._evict_expired_items_locked()
            cache._release_evicted_items(evicted)
            self.assertFalse(cache._cache)
            self.assertLessEqual(mx.get_active_memory(), baseline)
            self.assertEqual(mx.get_cache_memory(), 0)
        finally:
            cache._stop_cleanup_thread()


if __name__ == "__main__":
    unittest.main()
