#!/Users/jrg/local-llm/venv/bin/python3
"""Launch MLX Omni with working allocator cleanup on the installed MLX API.

mlx-omni-server 0.5.3 imports nonexistent mlx.metal and silently skips cache
cleanup on mlx 0.31.2. Keep the compatibility fix outside the disposable venv.
Remove this shim once the installed upstream eviction path uses mlx.core.
"""
import gc
from importlib import import_module

import mlx.core as mx


def clear_mlx_memory():
    gc.collect()
    mx.clear_cache()


def install_cleanup():
    cache = import_module("mlx_omni_server.chat.mlx.wrapper_cache")
    cache.clear_mlx_memory = clear_mlx_memory


if __name__ == "__main__":
    install_cleanup()
    from mlx_omni_server.main import start
    start()
