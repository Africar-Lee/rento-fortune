module.exports = {
  apps: [
    {
      name: 'rento-fortune',
      script: 'server/dist/server/src/index.js',
      instances: 1, // 单实例内存态：禁止开启 cluster 多进程，避免房间内存隔离
      exec_mode: 'fork',
      node_args: '--max-old-space-size=512',
      max_memory_restart: '650M',
      watch: false,
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
        HOST: '0.0.0.0',
      },
      error_file: './logs/err.log',
      out_file: './logs/out.log',
      merge_logs: true,
      time: true,
    },
  ],
};
