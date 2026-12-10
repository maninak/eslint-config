<script setup lang="ts">
const title: any = 1
const label = !!title ? 'shown' : 'hidden'
</script>

<template>
  <div>{{ label }}</div>
</template>
